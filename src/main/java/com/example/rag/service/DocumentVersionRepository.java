package com.example.rag.service;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;

import com.example.rag.common.Visibility;
import com.example.rag.dto.DocumentSummary;
import com.example.rag.dto.DocumentTrashSummary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** 文档主表与版本事实表的数据访问层：document / document_version 的全部读写集中在这里。 块元数据只作为检索过滤的投影，版本号与审批状态一律以这两张表为准，不再从块上回读。 */
@Repository
public class DocumentVersionRepository {

    /** 版本生命周期：当前已发布。 */
    public static final String LIFECYCLE_CURRENT = "CURRENT";
    /** 版本生命周期：待审批候选。 */
    public static final String LIFECYCLE_PENDING = "PENDING";
    /** 版本生命周期：入库处理中。 */
    public static final String LIFECYCLE_PROCESSING = "PROCESSING";
    /** 版本生命周期：已被新版替换，保留供回滚。 */
    public static final String LIFECYCLE_SUPERSEDED = "SUPERSEDED";
    /** 版本生命周期：入库失败，已清理，不再参与任何查询。 */
    public static final String LIFECYCLE_FAILED = "FAILED";

    private static final String VERSION_COLUMNS =
            "source, version, batch, file_hash, visibility, status, prev_status, lifecycle_state, chunk_count";

    private final JdbcTemplate jdbcTemplate;

    public DocumentVersionRepository(JdbcTemplate jdbcTemplate) {
        this.jdbcTemplate = jdbcTemplate;
    }

    /** 一条版本记录的快照。 */
    public record VersionRow(String source, int version, String batch, String fileHash, String visibility,
                             String status, String prevStatus, String lifecycleState, int chunkCount) {
    }

    /** 清理旧版时定位的一个具体版本。 */
    public record VersionRef(String source, int version) {
    }

    /** 建文档主表行；已存在时不动，保证 source 是原子的占用标记。 */
    public boolean reserveSource(String source) {
        return jdbcTemplate.update("INSERT INTO document(source, next_version) VALUES (?, 1) "
                + "ON CONFLICT (source) DO NOTHING", source) > 0;
    }

    /** 确保文档主表行存在（版本登记前调用）。 */
    public void ensureDocument(String source) {
        jdbcTemplate.update("INSERT INTO document(source, next_version) VALUES (?, 1) ON CONFLICT (source) DO NOTHING",
                source);
    }

    /** 没有版本也没有当前版的空壳文档可以释放掉，释放后同名可重新上传。 */
    public void releaseSourceIfEmpty(String source) {
        jdbcTemplate.update("DELETE FROM document WHERE source = ? AND current_version IS NULL "
                        + "AND NOT EXISTS (SELECT 1 FROM document_version WHERE document_version.source = document.source)",
                source);
    }

    /** 原子递增并返回预留的版本号：并发上传同名文档不会拿到同一个版本号。 */
    public int reserveVersionNumber(String source) {
        Integer version = jdbcTemplate.queryForObject(
                "UPDATE document SET next_version = next_version + 1, updated_at = now() "
                        + "WHERE source = ? RETURNING next_version - 1", Integer.class, source);
        if (version == null || version < 1) {
            throw new IllegalStateException("无法预留文档版本");
        }
        return version;
    }

    /** 登记一个处理中的版本批次。 */
    public void insertVersion(String source, int version, String batch, String fileHash, String visibility,
                              String status, String username) {
        jdbcTemplate.update("INSERT INTO document_version(source, version, batch, file_hash, visibility, status, "
                        + "lifecycle_state, username) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                source, version, batch, fileHash, visibility, status, LIFECYCLE_PROCESSING, username);
    }

    /** 当前已发布版本；没有时返回 null。 */
    public VersionRow findCurrentVersion(String source) {
        List<VersionRow> rows = queryVersions("SELECT " + VERSION_COLUMNS + " FROM document_version "
                + "WHERE source = ? AND lifecycle_state = 'CURRENT' ORDER BY version DESC LIMIT 1", source);
        if (rows.isEmpty()) {
            return null;
        }
        return rows.get(0);
    }

    /** 待审批候选版本（入库处理中或已提交待审）；没有时返回 null。 */
    public VersionRow findCandidateVersion(String source) {
        List<VersionRow> rows = queryVersions("SELECT " + VERSION_COLUMNS + " FROM document_version "
                + "WHERE source = ? AND lifecycle_state IN ('PROCESSING','PENDING') ORDER BY version DESC LIMIT 1", source);
        if (rows.isEmpty()) {
            return null;
        }
        return rows.get(0);
    }

    /** 指定版本；不存在时返回 null。 */
    public VersionRow findVersion(String source, int version) {
        List<VersionRow> rows = queryVersions("SELECT " + VERSION_COLUMNS + " FROM document_version "
                + "WHERE source = ? AND version = ?", source, version);
        if (rows.isEmpty()) {
            return null;
        }
        return rows.get(0);
    }

    /** 指定批次对应的版本；不存在时返回 null。 */
    public VersionRow findVersionByBatch(String source, String batch) {
        List<VersionRow> rows = queryVersions("SELECT " + VERSION_COLUMNS + " FROM document_version "
                + "WHERE source = ? AND batch = ?", source, batch);
        if (rows.isEmpty()) {
            return null;
        }
        return rows.get(0);
    }

    /** 文档的全部有效版本号（不含失败批次），按版本升序。 */
    public List<Integer> listVersions(String source) {
        return jdbcTemplate.query("SELECT version FROM document_version WHERE source = ? AND lifecycle_state <> 'FAILED' "
                + "ORDER BY version", (rs, rowNum) -> rs.getInt(1), source);
    }

    /** 锁住文档主表行并返回当前版本号，串行化同一文档的状态变更。 */
    public int lockCurrentVersion(String source) {
        Integer current = jdbcTemplate.queryForObject(
                "SELECT current_version FROM document WHERE source = ? FOR UPDATE", Integer.class, source);
        if (current == null) {
            return 0;
        }
        return current;
    }

    /** 更新文档的当前版本指针。 */
    public void updateCurrentVersion(String source, int version) {
        jdbcTemplate.update("UPDATE document SET current_version = ?, updated_at = now() WHERE source = ?",
                version, source);
    }

    /** 更新版本的状态与生命周期。 */
    public void updateVersionState(String source, int version, String status, String lifecycleState) {
        jdbcTemplate.update("UPDATE document_version SET status = ?, lifecycle_state = ?, updated_at = now() "
                + "WHERE source = ? AND version = ?", status, lifecycleState, source, version);
    }

    /** 发布版本：状态落定、生命周期转当前版并记发布时间。 */
    public void publishVersionState(String source, int version, String status) {
        jdbcTemplate.update("UPDATE document_version SET status = ?, lifecycle_state = ?, published_at = now(), "
                + "updated_at = now() WHERE source = ? AND version = ?", status, LIFECYCLE_CURRENT, source, version);
    }

    /** 把该文档除指定版本外的其它版本标为已被替换。 */
    public void supersedeOtherVersions(String source, int keepVersion) {
        jdbcTemplate.update("UPDATE document_version SET lifecycle_state = 'SUPERSEDED', status = 'superseded', "
                        + "updated_at = now() WHERE source = ? AND version <> ? AND lifecycle_state <> 'FAILED'",
                source, keepVersion);
    }

    /** 把指定版本标为已被替换（回滚时把当前版让位给目标版）。 */
    public void supersedeVersion(String source, int version) {
        jdbcTemplate.update("UPDATE document_version SET lifecycle_state = ?, status = 'superseded', "
                        + "superseded_at = now(), updated_at = now() WHERE source = ? AND version = ?",
                LIFECYCLE_SUPERSEDED, source, version);
    }

    /** 恢复版本为当前版并落回它原来的审批状态；返回改动的行数。 */
    public int restoreVersion(String source, int version, String status) {
        return jdbcTemplate.update("UPDATE document_version SET lifecycle_state = ?, status = ?, updated_at = now(), "
                        + "published_at = now() WHERE source = ? AND version = ?",
                LIFECYCLE_CURRENT, status, source, version);
    }

    /** 更新版本可见性。 */
    public void updateVersionVisibility(String source, int version, String visibility) {
        jdbcTemplate.update("UPDATE document_version SET visibility = ?, updated_at = now() "
                + "WHERE source = ? AND version = ?", visibility, source, version);
    }

    /** 回填版本实际块数。 */
    public void updateChunkCount(String source, int version, int chunkCount) {
        jdbcTemplate.update("UPDATE document_version SET chunk_count = ?, updated_at = now() "
                + "WHERE source = ? AND version = ?", chunkCount, source, version);
    }

    /** 移入回收站：先记住删除前的状态，块投影按它改成 deleted。 */
    public int markVersionsDeleted(String source) {
        return jdbcTemplate.update("UPDATE document_version SET deleted_prev_status = status, status = ?, "
                        + "updated_at = now() WHERE source = ? AND lifecycle_state IN ('CURRENT','PENDING','PROCESSING') "
                        + "AND deleted_prev_status IS NULL", MetadataKeys.DELETED_STATUS, source);
    }

    /** 恢复回收站：状态回填删除前的值。 */
    public int restoreVersions(String source) {
        return jdbcTemplate.update("UPDATE document_version SET status = deleted_prev_status, "
                + "deleted_prev_status = NULL, updated_at = now() WHERE source = ? AND deleted_prev_status IS NOT NULL",
                source);
    }

    /** 标记文档已删除；返回实际改动的行数。 */
    public int markDocumentDeleted(String source, String username) {
        return jdbcTemplate.update("UPDATE document SET deleted_at = now(), deleted_by = ?, updated_at = now() "
                + "WHERE source = ? AND deleted_at IS NULL", username, source);
    }

    /** 清除文档删除标记。 */
    public void clearDocumentDeleted(String source) {
        jdbcTemplate.update("UPDATE document SET deleted_at = NULL, deleted_by = NULL, updated_at = now() "
                + "WHERE source = ?", source);
    }

    /** 文档是否在回收站。 */
    public boolean isDeleted(String source) {
        Integer count = jdbcTemplate.queryForObject(
                "SELECT count(*) FROM document WHERE source = ? AND deleted_at IS NOT NULL", Integer.class, source);
        return count != null && count > 0;
    }

    /** 入库失败：把该批次标记为失败并清理，失败批次不再参与任何查询。 */
    public void failVersionsByBatch(String batch) {
        jdbcTemplate.update("UPDATE document_version SET lifecycle_state = 'FAILED', updated_at = now() "
                + "WHERE batch = ? AND lifecycle_state IN ('PROCESSING','PENDING')", batch);
    }

    /** 删除该文档的全部版本记录。 */
    public void deleteVersionsBySource(String source) {
        jdbcTemplate.update("DELETE FROM document_version WHERE source = ?", source);
    }

    /** 删除该文档的某一个版本记录。 */
    public void deleteVersion(String source, int version) {
        jdbcTemplate.update("DELETE FROM document_version WHERE source = ? AND version = ?", source, version);
    }

    /** 删除该文档的主表记录。 */
    public void deleteDocumentRow(String source) {
        jdbcTemplate.update("DELETE FROM document WHERE source = ?", source);
    }

    /** 待清理的旧版本：每篇文档保留最新的 keep 个历史版，其余交出去。 */
    public List<VersionRef> findSupersededVersionsToPurge(int keep) {
        return jdbcTemplate.query("SELECT source, version FROM (SELECT dv.source, dv.version, row_number() OVER "
                        + "(PARTITION BY dv.source ORDER BY dv.version DESC) AS rn FROM document_version dv "
                        + "JOIN document d ON d.source = dv.source "
                        + "WHERE dv.lifecycle_state = 'SUPERSEDED' AND d.deleted_at IS NULL) ranked WHERE rn > ?",
                (rs, rowNum) -> new VersionRef(rs.getString("source"), rs.getInt("version")), keep);
    }

    /** 一段带参数的子查询：SQL 片段与参数值必须成对使用。 */
    private record Selection(String sql, List<Object> params) {
    }

    /** 文档清单：每个 source 取当前版或待审批候选版，按可见范围过滤后分页。 */
    public List<DocumentSummary> listDocuments(String department, int page, int size,
                                               String status, boolean includePending) {
        Selection selection = documentSelection(department, status, includePending);
        Integer total = jdbcTemplate.queryForObject("SELECT count(*) FROM (" + selection.sql() + ") selected",
                Integer.class, selection.params().toArray());
        List<Object> pageParams = new ArrayList<>(selection.params());
        pageParams.add(size);
        pageParams.add(page * size);
        List<DocumentSummary> documents = jdbcTemplate.query("SELECT source, visibility, status, version, "
                        + "chunk_count, has_blob FROM (" + selection.sql() + ") selected LIMIT ? OFFSET ?",
                (rs, rowNum) -> {
                    DocumentSummary summary = new DocumentSummary();
                    summary.setSource(rs.getString("source"));
                    summary.setVisibility(rs.getString("visibility"));
                    summary.setChunks(rs.getInt("chunk_count"));
                    summary.setStatus(rs.getString("status"));
                    summary.setVersion(rs.getInt("version"));
                    summary.setHasBlob(rs.getBoolean("has_blob"));
                    return summary;
                }, pageParams.toArray());
        if (documents == null) {
            return List.of();
        }
        return documents;
    }

    /** 文档清单总数（与 listDocuments 用同一套筛选条件）。 */
    public int countDocuments(String department, String status, boolean includePending) {
        Selection selection = documentSelection(department, status, includePending);
        Integer total = jdbcTemplate.queryForObject("SELECT count(*) FROM (" + selection.sql() + ") selected",
                Integer.class, selection.params().toArray());
        if (total == null) {
            return 0;
        }
        return total;
    }

    /** 回收站清单：已删除文档及其删除前的版本信息，按可见范围过滤后分页。 */
    public List<DocumentTrashSummary> listTrash(String department, int page, int size) {
        Selection selection = trashSelection(department);
        List<Object> pageParams = new ArrayList<>(selection.params());
        pageParams.add(size);
        pageParams.add(page * size);
        return jdbcTemplate.query("SELECT source, visibility, status, version, chunk_count, has_blob, deleted_at, "
                        + "deleted_by FROM (" + selection.sql() + ") selected LIMIT ? OFFSET ?",
                (rs, rowNum) -> {
                    DocumentTrashSummary summary = new DocumentTrashSummary();
                    summary.setSource(rs.getString("source"));
                    summary.setVisibility(rs.getString("visibility"));
                    summary.setStatus(rs.getString("status"));
                    summary.setVersion(rs.getInt("version"));
                    summary.setChunks(rs.getInt("chunk_count"));
                    summary.setHasBlob(rs.getBoolean("has_blob"));
                    summary.setDeletedAt(rs.getObject("deleted_at", OffsetDateTime.class));
                    summary.setDeletedBy(rs.getString("deleted_by"));
                    return summary;
                }, pageParams.toArray());
    }

    /** 回收站清单总数。 */
    public int countTrash(String department) {
        Selection selection = trashSelection(department);
        Integer total = jdbcTemplate.queryForObject("SELECT count(*) FROM (" + selection.sql() + ") selected",
                Integer.class, selection.params().toArray());
        if (total == null) {
            return 0;
        }
        return total;
    }

    /** 回收站中该文档的可见性；不在回收站返回 null。 */
    public String getTrashVisibility(String source) {
        List<String> rows = jdbcTemplate.query("SELECT dv.visibility FROM document d "
                        + "JOIN document_version dv ON dv.source = d.source "
                        + "WHERE d.source = ? AND d.deleted_at IS NOT NULL AND dv.lifecycle_state <> 'FAILED' "
                        + "ORDER BY CASE WHEN dv.lifecycle_state IN ('CURRENT','PENDING','PROCESSING') THEN 0 ELSE 1 END, "
                        + "dv.version DESC LIMIT 1", (rs, rowNum) -> rs.getString(1), source);
        if (rows.isEmpty()) {
            return null;
        }
        return rows.get(0);
    }

    /** 文档清单的公共查询：可见范围 + 审批状态筛选 + 每个 source 取一版。 department 为 null 表示不限范围（管理员未指定部门），不加可见性条件； 否则看全员可见加该部门。 */
    private Selection documentSelection(String department, String status, boolean includePending) {
        StringBuilder sql = new StringBuilder("SELECT DISTINCT ON (dv.source) dv.source, dv.visibility, "
                + "dv.status, dv.version, dv.chunk_count, "
                + "EXISTS (SELECT 1 FROM document_blob b WHERE b.source = dv.source AND b.version = dv.version) AS has_blob "
                + "FROM document_version dv JOIN document d ON d.source = dv.source "
                + "WHERE d.deleted_at IS NULL AND ");
        List<Object> params = new ArrayList<>();
        if (department != null) {
            sql.append("dv.visibility IN (?, ?) AND ");
            params.add(Visibility.ALL);
            params.add(department);
        }
        sql.append("dv.lifecycle_state <> 'FAILED'");
        if (status != null && !status.isBlank()) {
            String cleanStatus = status.trim().toLowerCase();
            if (!includePending && !"approved".equals(cleanStatus)) {
                sql.append(" AND 1 = 0");
            } else {
                sql.append(" AND dv.status = ?");
                params.add(cleanStatus);
                if (!includePending) {
                    sql.append(" AND dv.lifecycle_state = 'CURRENT'");
                }
            }
        } else if (!includePending) {
            sql.append(" AND dv.lifecycle_state = 'CURRENT' AND dv.status = 'approved'");
        } else {
            sql.append(" AND dv.lifecycle_state IN ('CURRENT','PENDING','PROCESSING')");
        }
        sql.append(" ORDER BY dv.source, CASE WHEN dv.lifecycle_state IN ('PENDING','PROCESSING') "
                + "THEN 0 ELSE 1 END, dv.version DESC");
        return new Selection(sql.toString(), params);
    }

    /** 回收站清单的公共查询；department 为 null 同样表示不限范围。 */
    private Selection trashSelection(String department) {
        StringBuilder sql = new StringBuilder("SELECT DISTINCT ON (d.source) d.source, dv.visibility, "
                + "COALESCE(dv.deleted_prev_status, 'deleted') AS status, dv.version, dv.chunk_count, "
                + "d.deleted_at, d.deleted_by, EXISTS (SELECT 1 FROM document_blob b "
                + "WHERE b.source = d.source AND b.version = dv.version) AS has_blob "
                + "FROM document d JOIN document_version dv ON dv.source = d.source "
                + "WHERE d.deleted_at IS NOT NULL AND dv.lifecycle_state <> 'FAILED'");
        List<Object> params = new ArrayList<>();
        if (department != null) {
            sql.append(" AND dv.visibility IN (?, ?)");
            params.add(Visibility.ALL);
            params.add(department);
        }
        sql.append(" ORDER BY d.source, CASE WHEN dv.lifecycle_state IN ('CURRENT','PENDING','PROCESSING') "
                + "THEN 0 ELSE 1 END, dv.version DESC");
        return new Selection(sql.toString(), params);
    }

    private List<VersionRow> queryVersions(String sql, Object... params) {
        return jdbcTemplate.query(sql, (rs, rowNum) -> new VersionRow(rs.getString("source"), rs.getInt("version"),
                rs.getString("batch"), rs.getString("file_hash"), rs.getString("visibility"),
                rs.getString("status"), rs.getString("prev_status"), rs.getString("lifecycle_state"),
                rs.getInt("chunk_count")), params);
    }
}
