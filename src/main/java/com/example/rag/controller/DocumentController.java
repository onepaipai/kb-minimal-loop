package com.example.rag.controller;

import java.util.Map;
import java.util.Set;

import com.example.rag.common.Codes;
import com.example.rag.common.Visibility;
import com.example.rag.dto.DeleteDocumentResponse;
import com.example.rag.dto.DocumentListResponse;
import com.example.rag.dto.DocumentTrashListResponse;
import com.example.rag.service.AuditService;
import com.example.rag.security.DepartmentScope;
import com.example.rag.security.UserPrincipal;
import com.example.rag.service.DocumentBatchService;
import com.example.rag.service.DocumentBlobService;
import com.example.rag.service.DocumentManageService;
import com.example.rag.service.KnowledgeEntryService;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** 已入库文档管理接口：清单、删除与审批（批准/驳回）；条目来源的文档会同步条目行状态。 */
@RestController
@RequestMapping("/api")
public class DocumentController {

    private static final Set<String> STATUSES = Set.of(Codes.DOC_PENDING, Codes.DOC_APPROVED, Codes.DOC_REJECTED);

    private final DocumentManageService documentManageService;
    private final AuditService auditService;
    private final KnowledgeEntryService knowledgeEntryService;
    private final DocumentBlobService documentBlobService;
    private final DocumentBatchService documentBatchService;

    public DocumentController(DocumentManageService documentManageService, AuditService auditService,
                              KnowledgeEntryService knowledgeEntryService, DocumentBlobService documentBlobService,
                              DocumentBatchService documentBatchService) {
        this.documentManageService = documentManageService;
        this.auditService = auditService;
        this.knowledgeEntryService = knowledgeEntryService;
        this.documentBlobService = documentBlobService;
        this.documentBatchService = documentBatchService;
    }

    /** 已入库文档清单：按角色与部门参数过滤，支持状态筛选与分页。 */
    @GetMapping("/documents")
    public DocumentListResponse documents(@RequestParam(value = "department", required = false) String department,
                                          @RequestParam(value = "page", defaultValue = "0") int page,
                                          @RequestParam(value = "size", defaultValue = "20") int size,
                                          @RequestParam(value = "status", required = false) String status) {
        if (page < 0 || size < 1 || size > 100) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "page 从 0 起，size 仅允许 1-100");
        }
        if (status != null && !STATUSES.contains(status.trim().toLowerCase())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "status 只允许 pending、approved、rejected");
        }
        UserPrincipal user = DepartmentScope.currentUser();
        boolean includePending = user != null && (user.isAdmin() || user.isDeptAdmin());
        if (!includePending && status != null && !Codes.DOC_APPROVED.equals(status.trim().toLowerCase())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "普通用户只能查看已发布文档");
        }
        String requested = null;
        if (department != null) {
            requested = Visibility.normalize(department);
        }
        String effectiveDepartment = DepartmentScope.managementDepartment(user, requested);
        return documentManageService.listDocuments(effectiveDepartment, page, size, status, includePending);
    }

    /** 将指定文档移入回收站：管理员可删全部，部门管理员只删本部门的；关联条目保留待恢复。 */
    @DeleteMapping("/document")
    public DeleteDocumentResponse deleteDocument(@RequestParam("source") String source) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        String visibility = requireDocumentVisibility(source);
        DepartmentScope.requireCanDeleteDocument(user, visibility);
        DeleteDocumentResponse response = documentManageService.deleteDocument(source, user.username());
        auditService.record(user.username(), Codes.AUDIT_DELETE_DOC, source,
                "deletedChunks=" + response.getDeletedChunks());
        return response;
    }

    /** 回收站文档清单：只对管理员和部门管理员开放，沿用文档可见性范围。 */
    @GetMapping("/documents/trash")
    public DocumentTrashListResponse trash(@RequestParam(value = "department", required = false) String department,
                                           @RequestParam(value = "page", defaultValue = "0") int page,
                                           @RequestParam(value = "size", defaultValue = "20") int size) {
        if (page < 0 || size < 1 || size > 100) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "page 从 0 起，size 仅允许 1-100");
        }
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        if (!user.isAdmin() && !user.isDeptAdmin()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "没有权限查看回收站");
        }
        String requested = null;
        if (department != null) {
            requested = Visibility.normalize(department);
        }
        String effectiveDepartment = DepartmentScope.managementDepartment(user, requested);
        return documentManageService.listTrash(effectiveDepartment, page, size);
    }

    /** 恢复回收站文档：恢复删除前的审批状态和可检索状态。 */
    @PostMapping("/document/restore")
    public Map<String, Object> restore(@RequestParam("source") String source) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        String visibility = requireTrashVisibility(source);
        DepartmentScope.requireCanDeleteDocument(user, visibility);
        int restored = documentManageService.restoreDocument(source);
        knowledgeEntryService.syncStatusBySource(source, documentManageService.currentStatus(source));
        auditService.record(user.username(), Codes.AUDIT_RESTORE_DOC, source, "restoredVersions=" + restored);
        return Map.of("source", source, "restoredVersions", restored);
    }

    /** 永久删除回收站文档：仅管理员可执行，删除块、版本、原件和关联条目。 */
    @DeleteMapping("/document/permanent")
    public DeleteDocumentResponse permanentDelete(@RequestParam("source") String source) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        if (!user.isAdmin()) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "只有管理员可以永久删除文档");
        }
        requireTrashVisibility(source);
        DeleteDocumentResponse response = documentManageService.permanentlyDeleteDocument(source);
        knowledgeEntryService.deleteBySource(source);
        auditService.record(user.username(), Codes.AUDIT_PURGE_DOC, source,
                "deletedChunks=" + response.getDeletedChunks());
        return response;
    }

    /** 批准文档发布：整篇文档的块统一改成已发布，问答开始能查到；条目来源同步条目行状态。 */
    @PostMapping("/document/approve")
    public Map<String, Object> approveDocument(@RequestParam("source") String source) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        DepartmentScope.requireCanApprove(user, requireCandidateVisibility(source));
        return documentBatchService.reviewOne(source, Codes.DOC_APPROVED, null, user);
    }

    /** 驳回文档：可带 reason，理由写进审计与上传人通知；条目来源同步条目行状态。 */
    @PostMapping("/document/reject")
    public Map<String, Object> rejectDocument(@RequestParam("source") String source,
                                              @RequestParam(value = "reason", required = false) String reason) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        DepartmentScope.requireCanApprove(user, requireCandidateVisibility(source));
        return documentBatchService.reviewOne(source, Codes.DOC_REJECTED, reason, user);
    }

    /** 回滚到指定旧版：目标版恢复成被替换之前的状态，当前版改成 superseded；条目来源按恢复后的状态同步。 */
    @PostMapping("/document/rollback")
    public Map<String, Object> rollbackDocument(@RequestParam("source") String source,
                                                @RequestParam("version") int version) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        String visibility = requireDocumentVisibility(source);
        DepartmentScope.requireCanApprove(user, visibility);
        int chunks = documentManageService.rollback(source, version);
        knowledgeEntryService.syncStatusBySource(source, documentManageService.currentStatus(source));
        auditService.record(user.username(), Codes.AUDIT_ROLLBACK, source, "version=" + version + ",chunks=" + chunks);
        return Map.of("source", source, "version", version, "chunks", chunks);
    }

    /** 某篇文档的全部版本号（回滚下拉框用）：管理员与本部门管理员可看。 */
    @GetMapping("/document/versions")
    public Map<String, Object> documentVersions(@RequestParam("source") String source) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        String visibility = requireDocumentVisibility(source);
        DepartmentScope.requireCanApprove(user, visibility);
        return Map.of("source", source, "versions", documentManageService.listVersions(source));
    }

    /** 下载原始文档：按 source 与版本取上传时的原件字节；只本人可见范围内的文档能下。 */
    @GetMapping("/document/download")
    public ResponseEntity<byte[]> download(@RequestParam("source") String source,
                                           @RequestParam(value = "version", required = false) Integer version) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        int target;
        String visibility;
        String status;
        if (version == null) {
            target = documentManageService.currentVersion(source);
            visibility = requireDocumentVisibility(source);
            status = documentManageService.currentStatus(source);
        } else {
            target = version;
            visibility = requireVersionVisibility(source, target);
            status = documentManageService.getVersionStatus(source, target);
        }
        requireCanRead(user, visibility, status, version != null);
        DocumentBlobService.Blob blob = documentBlobService.find(source, target);
        if (blob == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "该版本没有原始文件（可能是历史上传，未保存原件）");
        }
        String contentType = blob.contentType();
        if (contentType == null) {
            contentType = MediaType.APPLICATION_OCTET_STREAM_VALUE;
        }
        String encodedName = java.net.URLEncoder.encode(blob.filename(), java.nio.charset.StandardCharsets.UTF_8)
                .replace("+", "%20");
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename*=UTF-8''" + encodedName)
                .contentType(MediaType.parseMediaType(contentType))
                .body(blob.bytes());
    }

    /** 在线文本预览：按块号拼回全文；传 version 可取指定旧版，供版本对比。 */
    @GetMapping("/document/preview")
    public Map<String, Object> preview(@RequestParam("source") String source,
                                       @RequestParam(value = "version", required = false) Integer version) {
        UserPrincipal user = DepartmentScope.requireCurrentUser();
        String visibility;
        String status;
        if (version == null) {
            visibility = requireDocumentVisibility(source);
            status = documentManageService.currentStatus(source);
        } else {
            visibility = requireVersionVisibility(source, version);
            status = documentManageService.getVersionStatus(source, version);
        }
        requireCanRead(user, visibility, status, version != null);
        String versionLabel = "current";
        if (version != null) {
            versionLabel = String.valueOf(version);
        }
        return Map.of("source", source, "version", versionLabel,
                "text", documentManageService.previewText(source, version));
    }

    /** 读权限：普通用户只能读已发布当前版，管理角色可读本部门历史版本。 */
    private void requireCanRead(UserPrincipal user, String visibility, String status, boolean history) {
        if (user.isAdmin()) {
            return;
        }
        if (history) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "只有管理员能查看历史版本");
        }
        if (!Codes.DOC_APPROVED.equals(status)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "文档当前不可见");
        }
        if (Visibility.ALL.equals(visibility)
                || (user.department() != null && user.department().equals(visibility))) {
            return;
        }
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, "无权查看该文档");
    }

    private String requireDocumentVisibility(String source) {
        String visibility = documentManageService.getVisibility(source);
        if (visibility == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "文档不存在");
        }
        return visibility;
    }

    private String requireTrashVisibility(String source) {
        String visibility = documentManageService.getTrashVisibility(source);
        if (visibility == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "回收站中不存在该文档");
        }
        return visibility;
    }

    private String requireCandidateVisibility(String source) {
        String visibility = documentManageService.getCandidateVisibility(source);
        if (visibility == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "待审批文档不存在");
        }
        return visibility;
    }

    private String requireVersionVisibility(String source, int version) {
        if (version < 1) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "version 必须大于 0");
        }
        String visibility = documentManageService.getVersionVisibility(source, version);
        if (visibility == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "目标版本不存在");
        }
        return visibility;
    }
}
