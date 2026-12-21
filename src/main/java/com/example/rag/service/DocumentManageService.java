package com.example.rag.service;

import java.util.List;

import com.example.rag.common.Codes;
import com.example.rag.common.TextUtils;
import com.example.rag.dto.DeleteDocumentResponse;
import com.example.rag.dto.DocumentListResponse;
import com.example.rag.dto.DocumentSummary;
import com.example.rag.dto.DocumentTrashListResponse;
import com.example.rag.dto.DocumentTrashSummary;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** 知识库文档管理服务：清单、版本、审批、回滚、批次补偿和原件生命周期。 版本与审批状态的事实来源是 document_version 表，块上的状态只是检索过滤用的投影， 两边在这里同一个事务里同步。 */
@Service
public class DocumentManageService {

    private final DocumentVersionRepository versionRepository;
    private final ChunkStore chunkStore;
    private final DocumentBlobService documentBlobService;

    public DocumentManageService(DocumentVersionRepository versionRepository, ChunkStore chunkStore,
                                 DocumentBlobService documentBlobService) {
        this.versionRepository = versionRepository;
        this.chunkStore = chunkStore;
        this.documentBlobService = documentBlobService;
    }

    /** 按版本事实表列出每个 source 的当前版或待审批候选版。 */
    public DocumentListResponse listDocuments(String department, int page, int size,
                                              String status, boolean includePending) {
        List<DocumentSummary> documents = versionRepository.listDocuments(department, page, size, status,
                includePending);
        DocumentListResponse response = new DocumentListResponse();
        response.setDocuments(documents);
        response.setTotal(versionRepository.countDocuments(department, status, includePending));
        response.setPage(page);
        response.setSize(size);
        return response;
    }

    /** 当前已发布版本的可见性；没有已发布版本时回退到处理中的候选版本。回收站里的文档返回 null。 */
    public String getVisibility(String source) {
        if (versionRepository.isDeleted(source)) {
            return null;
        }
        DocumentVersionRepository.VersionRow row = versionRepository.findCurrentVersion(source);
        if (row == null) {
            row = versionRepository.findCandidateVersion(source);
        }
        if (row == null) {
            return null;
        }
        return row.visibility();
    }

    /** 待审批候选版本的可见性，审批接口必须使用它而不是已发布版本。 */
    public String getCandidateVisibility(String source) {
        if (versionRepository.isDeleted(source)) {
            return null;
        }
        DocumentVersionRepository.VersionRow candidate = versionRepository.findCandidateVersion(source);
        if (candidate == null) {
            return getVisibility(source);
        }
        return candidate.visibility();
    }

    /** 指定版本的可见性。 */
    public String getVersionVisibility(String source, int version) {
        if (versionRepository.isDeleted(source)) {
            return null;
        }
        DocumentVersionRepository.VersionRow row = versionRepository.findVersion(source, version);
        if (row == null) {
            return null;
        }
        return row.visibility();
    }

    /** 指定版本的审批状态。 */
    public String getVersionStatus(String source, int version) {
        if (versionRepository.isDeleted(source)) {
            return null;
        }
        DocumentVersionRepository.VersionRow row = versionRepository.findVersion(source, version);
        if (row == null) {
            return null;
        }
        return row.status();
    }

    /** 该来源名是否已被占用（回收站里的文档也算占用，防止同名条目重建）。 */
    public boolean hasDocument(String source) {
        if (versionRepository.findCurrentVersion(source) != null) {
            return true;
        }
        return versionRepository.findCandidateVersion(source) != null;
    }

    /** 跨文件上传与在线条目的 source 占用保护，利用 document 主键完成原子抢占。 */
    public boolean reserveSource(String source) {
        return versionRepository.reserveSource(source);
    }

    /** 没有版本也没有当前版的空壳文档可以释放掉，释放后同名可重新上传。 */
    public void releaseSourceIfEmpty(String source) {
        versionRepository.releaseSourceIfEmpty(source);
    }

    /** 当前已发布版本的审批状态；没有当前版时返回候选版本状态。 */
    public String currentStatus(String source) {
        DocumentVersionRepository.VersionRow row = versionRepository.findCurrentVersion(source);
        if (row == null) {
            row = versionRepository.findCandidateVersion(source);
        }
        if (row == null) {
            return null;
        }
        return row.status();
    }

    /** 当前已发布版本的文件哈希；处理中的版本不让重试请求误判为成功去重。 */
    public String findFileHash(String source) {
        DocumentVersionRepository.VersionRow row = versionRepository.findCurrentVersion(source);
        if (row == null) {
            return null;
        }
        return row.fileHash();
    }

    /** 预留一个新版本号并登记处理批次，数据库行更新保证并发 source 不会拿到相同版本。 */
    public int reserveVersion(String source, String batch, String fileHash, String visibility,
                              String status, String username) {
        if (versionRepository.isDeleted(source)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "文档在回收站，请先恢复或永久删除");
        }
        versionRepository.ensureDocument(source);
        int version = versionRepository.reserveVersionNumber(source);
        versionRepository.insertVersion(source, version, batch, fileHash, visibility, status, username);
        return version;
    }

    /** 当前已发布版本号；没有当前版时返回候选版本号，都没有则返回 0。 */
    public int currentVersion(String source) {
        DocumentVersionRepository.VersionRow row = versionRepository.findCurrentVersion(source);
        if (row == null) {
            row = versionRepository.findCandidateVersion(source);
        }
        if (row == null) {
            return 0;
        }
        return row.version();
    }

    /** 文档的全部有效版本号（回滚下拉框用）。 */
    public List<Integer> listVersions(String source) {
        return versionRepository.listVersions(source);
    }

    /** 批准或驳回：优先改候选版，没有候选版时才改当前版。 */
    public int setStatus(String source, String status) {
        DocumentVersionRepository.VersionRow target = versionRepository.findCandidateVersion(source);
        if (target == null) {
            target = versionRepository.findCurrentVersion(source);
        }
        if (target == null) {
            return 0;
        }
        return reviewVersion(source, target.version(), status);
    }

    /** 回滚到历史版本：状态、current_version 和块元数据在一个事务中变更。 */
    @Transactional
    public int rollback(String source, int version) {
        if (version < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "version 必须大于 0");
        }
        versionRepository.ensureDocument(source);
        int current = versionRepository.lockCurrentVersion(source);
        if (current < 1) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "文档不存在");
        }
        if (version == current) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "不能回滚到当前版本");
        }
        DocumentVersionRepository.VersionRow target = versionRepository.findVersion(source, version);
        if (target == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "目标版本不存在");
        }
        if (!DocumentVersionRepository.LIFECYCLE_SUPERSEDED.equals(target.lifecycleState())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "目标版本不是历史版本");
        }
        chunkStore.supersedeVersion(source, current);
        versionRepository.supersedeVersion(source, current);
        String restoredStatus = target.prevStatus();
        if (restoredStatus == null) {
            restoredStatus = Codes.DOC_APPROVED;
        }
        chunkStore.restoreVersionStatus(source, version, restoredStatus);
        int restored = versionRepository.restoreVersion(source, version, restoredStatus);
        versionRepository.updateCurrentVersion(source, version);
        return restored;
    }

    /** 当前版本的块数；没有版本时返回 0。 */
    public int countBySource(String source) {
        DocumentVersionRepository.VersionRow row = versionRepository.findCurrentVersion(source);
        if (row == null) {
            row = versionRepository.findCandidateVersion(source);
        }
        if (row == null) {
            return 0;
        }
        return chunkStore.countBySourceVersion(source, row.version());
    }

    /** 移入回收站：标记文档与版本，块投影同步改成 deleted，问答与正常清单自动排除。 */
    @Transactional
    public DeleteDocumentResponse deleteDocument(String source, String username) {
        int before = chunkStore.countAllBySource(source);
        int updated = versionRepository.markDocumentDeleted(source, username);
        if (updated == 0) {
            if (versionRepository.isDeleted(source)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "文档已在回收站");
            }
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "文档不存在");
        }
        versionRepository.markVersionsDeleted(source);
        int marked = chunkStore.markDeletedByVersions(source);
        if (marked == 0 && before > 0) {
            chunkStore.updateStatusBySource(source, MetadataKeys.DELETED_STATUS);
        }
        DeleteDocumentResponse response = new DeleteDocumentResponse();
        response.setSource(source);
        response.setDeletedChunks(before);
        response.setDeleted(before > 0);
        return response;
    }

    /** 回收站清单：已删除文档及其删除前的版本信息。 */
    public DocumentTrashListResponse listTrash(String department, int page, int size) {
        List<DocumentTrashSummary> documents = versionRepository.listTrash(department, page, size);
        DocumentTrashListResponse response = new DocumentTrashListResponse();
        response.setDocuments(documents);
        response.setTotal(versionRepository.countTrash(department));
        response.setPage(page);
        response.setSize(size);
        return response;
    }

    /** 文档是否在回收站。 */
    public boolean isDeleted(String source) {
        return versionRepository.isDeleted(source);
    }

    /** 回收站中该文档的可见性；不在回收站返回 null。 */
    public String getTrashVisibility(String source) {
        return versionRepository.getTrashVisibility(source);
    }

    /** 恢复回收站文档：按删除前记录的状态还原版本与块。 */
    @Transactional
    public int restoreDocument(String source) {
        if (!versionRepository.isDeleted(source)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "回收站中不存在该文档");
        }
        chunkStore.restoreStatusFromVersions(source);
        int restored = versionRepository.restoreVersions(source);
        versionRepository.clearDocumentDeleted(source);
        return restored;
    }

    /** 永久删除回收站文档：清掉块、版本、主表记录与原件。 */
    @Transactional
    public DeleteDocumentResponse permanentlyDeleteDocument(String source) {
        if (!versionRepository.isDeleted(source)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "回收站中不存在该文档");
        }
        int before = chunkStore.countAllBySource(source);
        chunkStore.deleteBySource(source);
        versionRepository.deleteVersionsBySource(source);
        versionRepository.deleteDocumentRow(source);
        documentBlobService.deleteBySource(source);
        DeleteDocumentResponse response = new DeleteDocumentResponse();
        response.setSource(source);
        response.setDeletedChunks(before);
        response.setDeleted(before > 0);
        return response;
    }

    /** 按块号拼回全文；不传版本时取当前已发布版本。 */
    public String previewText(String source) {
        return previewText(source, null);
    }

    /** 按块号拼回全文；传版本可取指定旧版，供版本对比。 */
    public String previewText(String source, Integer version) {
        if (version != null && version < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "version 必须大于 0");
        }
        int targetVersion = version;
        if (version == null) {
            targetVersion = publishedVersion(source);
        }
        return chunkStore.previewText(source, targetVersion);
    }

    /** 删除该文档的全部内容：块、版本、主表记录与原件。 */
    public void removeBySource(String source) {
        chunkStore.deleteBySource(source);
        documentBlobService.deleteBySource(source);
        versionRepository.deleteVersionsBySource(source);
        versionRepository.deleteDocumentRow(source);
    }

    /** 入库失败补偿：按批次精确清理，不能误删同名文档的其它版本。 */
    public void removeByBatch(String batch, String source, int version) {
        chunkStore.deleteByBatch(batch);
        versionRepository.failVersionsByBatch(batch);
        documentBlobService.deleteVersion(source, version);
    }

    /** 发布入库批次：先入后发布，新块在这一步才改成目标状态并把旧版标成 superseded。 */
    @Transactional
    public void publishVersion(String source, String batch, String status) {
        DocumentVersionRepository.VersionRow target = versionRepository.findVersionByBatch(source, batch);
        if (target == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "入库批次不存在");
        }
        int updated = chunkStore.updateStatusByBatch(source, batch, status);
        if (updated == 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "入库批次没有可发布的块");
        }
        versionRepository.ensureDocument(source);
        versionRepository.lockCurrentVersion(source);
        int chunkCount = chunkStore.countByBatch(source, batch);
        if (chunkCount < 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "入库批次块数无效");
        }
        versionRepository.updateChunkCount(source, target.version(), chunkCount);
        if (Codes.DOC_PENDING.equals(status)) {
            versionRepository.updateVersionState(source, target.version(), status,
                    DocumentVersionRepository.LIFECYCLE_PENDING);
            return;
        }
        versionRepository.publishVersionState(source, target.version(), status);
        versionRepository.supersedeOtherVersions(source, target.version());
        chunkStore.supersedeOtherVersions(source, target.version());
        versionRepository.updateCurrentVersion(source, target.version());
    }

    /** 回填分类与标签到当前版本的块元数据上。 */
    public void attachTagsAndCategory(String source, int version, String category, String tags) {
        String effectiveCategory = TextUtils.blankToNull(category);
        String effectiveTags = TextUtils.blankToNull(tags);
        if (effectiveCategory == null && effectiveTags == null) {
            return;
        }
        chunkStore.attachTagsAndCategory(source, version, effectiveCategory, effectiveTags);
    }

    /** 改可见性：优先改候选版，没有候选版时改当前版。 */
    public int updateVisibility(String source, String visibility) {
        DocumentVersionRepository.VersionRow target = versionRepository.findCandidateVersion(source);
        if (target == null) {
            target = versionRepository.findCurrentVersion(source);
        }
        if (target == null) {
            return 0;
        }
        versionRepository.updateVersionVisibility(source, target.version(), visibility);
        return chunkStore.updateVisibility(source, target.version(), visibility);
    }

    /** 清理旧版：每篇文档只保留最新的若干个历史版，其余连块带版本记录一起删掉。 */
    public int purgeOldSuperseded(int keep) {
        documentBlobService.purgeOld(keep);
        List<DocumentVersionRepository.VersionRef> targets = versionRepository.findSupersededVersionsToPurge(keep);
        int deleted = 0;
        for (DocumentVersionRepository.VersionRef target : targets) {
            deleted = deleted + chunkStore.deleteByVersion(target.source(), target.version());
            versionRepository.deleteVersion(target.source(), target.version());
        }
        return deleted;
    }

    /** 当前已发布版本号，没有当前版时返回 0。 */
    private int publishedVersion(String source) {
        DocumentVersionRepository.VersionRow row = versionRepository.findCurrentVersion(source);
        if (row == null) {
            return 0;
        }
        return row.version();
    }

    /** 审批一个具体版本：块投影与版本事实表同步变更。 */
    private int reviewVersion(String source, int version, String status) {
        int chunks = chunkStore.updateStatus(source, version, status);
        if (chunks == 0) {
            return 0;
        }
        versionRepository.ensureDocument(source);
        versionRepository.lockCurrentVersion(source);
        if (Codes.DOC_APPROVED.equals(status) || Codes.DOC_REJECTED.equals(status)) {
            versionRepository.publishVersionState(source, version, status);
            versionRepository.supersedeOtherVersions(source, version);
            chunkStore.supersedeOtherVersions(source, version);
            versionRepository.updateCurrentVersion(source, version);
        } else {
            versionRepository.updateVersionState(source, version, status, DocumentVersionRepository.LIFECYCLE_PENDING);
        }
        return chunks;
    }
}
