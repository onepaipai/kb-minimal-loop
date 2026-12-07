package com.example.rag.service;

import java.util.ArrayList;
import java.util.List;

import dev.langchain4j.data.segment.TextSegment;
import dev.langchain4j.store.embedding.EmbeddingStore;
import dev.langchain4j.store.embedding.filter.MetadataFilterBuilder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 向量块的存储与元数据投影：块的增删走 EmbeddingStore，检索要用的 status / visibility 等字段
 * 以 JSONB 投影形式写在块上。投影只是检索过滤用的拷贝，版本与审批状态的事实来源是
 * document_version 表，两边由文档版本服务在同一事务里同步。
 */
@Repository
public class ChunkStore {

    private final JdbcTemplate jdbcTemplate;
    private final EmbeddingStore<TextSegment> embeddingStore;

    public ChunkStore(JdbcTemplate jdbcTemplate, EmbeddingStore<TextSegment> embeddingStore) {
        this.jdbcTemplate = jdbcTemplate;
        this.embeddingStore = embeddingStore;
    }

    /** 删除该文档的全部块（含旧版）。 */
    public void deleteBySource(String source) {
        embeddingStore.removeAll(MetadataFilterBuilder.metadataKey(MetadataKeys.SOURCE).isEqualTo(source));
    }

    /** 按批次精确清理失败入库，不能误删同名文档的其它版本。 */
    public void deleteByBatch(String batch) {
        if (batch == null || batch.isBlank()) {
            return;
        }
        embeddingStore.removeAll(MetadataFilterBuilder.metadataKey(MetadataKeys.BATCH).isEqualTo(batch));
    }

    /** 删除指定版本的块；返回删除的块数。 */
    public int deleteByVersion(String source, int version) {
        return jdbcTemplate.update("DELETE FROM chunk_embedding WHERE metadata->>'source' = ? "
                + "AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?", source, version);
    }

    /** 改某个版本全部块的状态；返回改动的块数。 */
    public int updateStatus(String source, int version, String status) {
        return jdbcTemplate.update("UPDATE chunk_embedding SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), "
                        + "'{status}', to_jsonb(?::text)) WHERE metadata->>'source' = ? "
                        + "AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?", status, source, version);
    }

    /** 按批次改状态；返回改动的块数。 */
    public int updateStatusByBatch(String source, String batch, String status) {
        return jdbcTemplate.update("UPDATE chunk_embedding SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), "
                        + "'{status}', to_jsonb(?::text)) WHERE metadata->>'source' = ? "
                        + "AND COALESCE(metadata->>'batch', '') = ?", status, source, batch);
    }

    /** 把该来源的全部块改成指定状态（回收站兜底用）。 */
    public int updateStatusBySource(String source, String status) {
        return jdbcTemplate.update("UPDATE chunk_embedding SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), "
                + "'{status}', to_jsonb(?::text)) WHERE metadata->>'source' = ?", status, source);
    }

    /** 把该文档除指定版本外的其它块标为已被替换，并记下替换前的状态供回滚恢复。 */
    public void supersedeOtherVersions(String source, int keepVersion) {
        jdbcTemplate.update("UPDATE chunk_embedding SET metadata = jsonb_set(jsonb_set(COALESCE(metadata, '{}'::jsonb), "
                        + "'{status}', to_jsonb('superseded'::text)), '{prev_status}', "
                        + "to_jsonb(metadata->>'status')) WHERE metadata->>'source' = ? "
                        + "AND CAST(NULLIF(metadata->>'version','') AS INTEGER) <> ? "
                        + "AND metadata->>'status' <> 'superseded'", source, keepVersion);
    }

    /** 把某个版本标为已被替换，并记下替换前的状态供回滚恢复。 */
    public void supersedeVersion(String source, int version) {
        jdbcTemplate.update("UPDATE chunk_embedding SET metadata = jsonb_set(jsonb_set(COALESCE(metadata, '{}'::jsonb), "
                        + "'{status}', to_jsonb('superseded'::text)), '{prev_status}', "
                        + "to_jsonb(metadata->>'status')) WHERE metadata->>'source' = ? "
                        + "AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?", source, version);
    }

    /** 把某个版本的块状态改回指定值（回滚恢复用）。 */
    public void restoreVersionStatus(String source, int version, String status) {
        jdbcTemplate.update("UPDATE chunk_embedding SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), "
                        + "'{status}', to_jsonb(?::text)) WHERE metadata->>'source' = ? "
                        + "AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?", status, source, version);
    }

    /** 改某个版本全部块的可见性；返回改动的块数。 */
    public int updateVisibility(String source, int version, String visibility) {
        return jdbcTemplate.update("UPDATE chunk_embedding SET metadata = "
                        + "jsonb_set(COALESCE(metadata, '{}'::jsonb), '{visibility}', to_jsonb(?::text)) "
                        + "WHERE metadata->>'source' = ? "
                        + "AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?", visibility, source, version);
    }

    /** 回填分类与标签到某个版本的块上。 */
    public void attachTagsAndCategory(String source, int version, String category, String tags) {
        List<Object> params = new ArrayList<>();
        String metadataExpr = "COALESCE(metadata, '{}'::jsonb)";
        if (category != null) {
            metadataExpr = "jsonb_set(" + metadataExpr + ", '{category}', to_jsonb(?::text))";
            params.add(category);
        }
        if (tags != null) {
            metadataExpr = "jsonb_set(" + metadataExpr + ", '{tags}', to_jsonb(?::text))";
            params.add(tags);
        }
        if (params.isEmpty()) {
            return;
        }
        params.add(source);
        params.add(version);
        jdbcTemplate.update("UPDATE chunk_embedding SET metadata = " + metadataExpr
                + " WHERE metadata->>'source' = ? AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?",
                params.toArray());
    }

    /** 回收站标记：把已记下删除前状态的那些版本的块标成 deleted。 */
    public int markDeletedByVersions(String source) {
        return jdbcTemplate.update("UPDATE chunk_embedding c SET metadata = jsonb_set(COALESCE(c.metadata, '{}'::jsonb), "
                + "'{status}', to_jsonb(?::text)) WHERE c.metadata->>'source' = ? "
                + "AND CAST(NULLIF(c.metadata->>'version','') AS INTEGER) IN ("
                + "SELECT version FROM document_version WHERE source = ? AND deleted_prev_status IS NOT NULL)",
                MetadataKeys.DELETED_STATUS, source, source);
    }

    /** 回收站恢复：按版本表里记下的删除前状态还原块状态。 */
    public void restoreStatusFromVersions(String source) {
        jdbcTemplate.update("UPDATE chunk_embedding c SET metadata = jsonb_set(COALESCE(c.metadata, '{}'::jsonb), "
                        + "'{status}', to_jsonb(dv.deleted_prev_status)) FROM document_version dv "
                        + "WHERE dv.source = ? AND dv.deleted_prev_status IS NOT NULL "
                        + "AND c.metadata->>'source' = dv.source "
                        + "AND CAST(NULLIF(c.metadata->>'version','') AS INTEGER) = dv.version", source);
    }

    /** 某文档某个版本的块数。 */
    public int countBySourceVersion(String source, int version) {
        Integer count = jdbcTemplate.queryForObject("SELECT count(*) FROM chunk_embedding "
                        + "WHERE metadata->>'source' = ? AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ?",
                Integer.class, source, version);
        if (count == null) {
            return 0;
        }
        return count;
    }

    /** 某文档全部版本的块数。 */
    public int countAllBySource(String source) {
        Integer count = jdbcTemplate.queryForObject("SELECT count(*) FROM chunk_embedding "
                + "WHERE metadata->>'source' = ?", Integer.class, source);
        if (count == null) {
            return 0;
        }
        return count;
    }

    /** 某文档某批次入库的块数。 */
    public int countByBatch(String source, String batch) {
        Integer count = jdbcTemplate.queryForObject("SELECT count(*) FROM chunk_embedding "
                + "WHERE metadata->>'source' = ? AND COALESCE(metadata->>'batch','') = ?", Integer.class, source, batch);
        if (count == null) {
            return 0;
        }
        return count;
    }

    /** 按块号拼回某版本的全文，供预览与版本对比。 */
    public String previewText(String source, int version) {
        List<String> parts = jdbcTemplate.queryForList("SELECT COALESCE(text, '') FROM chunk_embedding "
                        + "WHERE metadata->>'source' = ? AND CAST(NULLIF(metadata->>'version','') AS INTEGER) = ? "
                        + "ORDER BY CAST(NULLIF(metadata->>'chunk_index','') AS INTEGER)",
                String.class, source, version);
        return String.join("\n\n", parts);
    }
}
