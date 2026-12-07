package com.example.rag.controller;

import com.example.rag.security.UserPrincipal;
import com.example.rag.service.AuditService;
import com.example.rag.service.DocumentBatchService;
import com.example.rag.service.DocumentBlobService;
import com.example.rag.service.DocumentManageService;
import com.example.rag.service.KnowledgeEntryService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.List;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;

/**
 * 文档清单与回收站的可见范围：管理员不指定部门时看全部（不限），
 * 部门管理员看本部门，无部门的普通用户只看全员可见；用 mock 的 Service，不碰真实库。
 */
@ExtendWith(MockitoExtension.class)
class DocumentControllerTest {

    @Mock
    private DocumentManageService documentManageService;
    @Mock
    private AuditService auditService;
    @Mock
    private KnowledgeEntryService knowledgeEntryService;
    @Mock
    private DocumentBlobService documentBlobService;
    @Mock
    private DocumentBatchService documentBatchService;

    private DocumentController controller;

    private void login(UserPrincipal user) {
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(user, null, List.of()));
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void adminWithoutDepartmentSeesAllDocuments() {
        controller = new DocumentController(documentManageService, auditService, knowledgeEntryService,
                documentBlobService, documentBatchService);
        login(new UserPrincipal("admin", "ADMIN", null));

        controller.documents(null, 0, 20, null);

        verify(documentManageService).listDocuments(isNull(), eq(0), eq(20), isNull(), eq(true));
    }

    @Test
    void adminWithDepartmentSeesOnlyThatDepartmentAndPublic() {
        controller = new DocumentController(documentManageService, auditService, knowledgeEntryService,
                documentBlobService, documentBatchService);
        login(new UserPrincipal("admin", "ADMIN", null));

        controller.documents("finance", 0, 20, null);

        verify(documentManageService).listDocuments(eq("finance"), eq(0), eq(20), isNull(), eq(true));
    }

    @Test
    void deptAdminWithoutDepartmentSeesOwnDepartment() {
        controller = new DocumentController(documentManageService, auditService, knowledgeEntryService,
                documentBlobService, documentBatchService);
        login(new UserPrincipal("hr-admin", "DEPT_ADMIN", "hr"));

        controller.documents(null, 0, 20, null);

        verify(documentManageService).listDocuments(eq("hr"), eq(0), eq(20), isNull(), eq(true));
    }

    @Test
    void userWithoutDepartmentOnlySeesPublicDocuments() {
        controller = new DocumentController(documentManageService, auditService, knowledgeEntryService,
                documentBlobService, documentBatchService);
        login(new UserPrincipal("li", "USER", null));

        controller.documents(null, 0, 20, null);

        verify(documentManageService).listDocuments(eq("all"), eq(0), eq(20), isNull(), eq(false));
    }

    @Test
    void adminSeesAllTrashedDocuments() {
        controller = new DocumentController(documentManageService, auditService, knowledgeEntryService,
                documentBlobService, documentBatchService);
        login(new UserPrincipal("admin", "ADMIN", null));

        controller.trash(null, 0, 20);

        verify(documentManageService).listTrash(isNull(), eq(0), eq(20));
    }
}
