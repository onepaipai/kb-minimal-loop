package com.example.rag.service;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

import com.example.rag.security.UserPrincipal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.web.server.ResponseStatusException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 标准答案服务：关键词归一、审计记录与批量删除的行级权限预检；用 mock 的 JdbcTemplate，不碰真实库。 */
@ExtendWith(MockitoExtension.class)
class FaqServiceTest {

    @Mock
    private JdbcTemplate jdbcTemplate;
    @Mock
    private AuditService auditService;

    @InjectMocks
    private FaqService faqService;

    private static FaqService.FaqEntry entry(UUID id, String department) {
        return new FaqService.FaqEntry(id, "问题", "答案", null, department, true,
                OffsetDateTime.now(), OffsetDateTime.now());
    }

    @Test
    void createNormalizesKeywordsAndRecordsAudit() {
        UUID id = UUID.randomUUID();
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(UUID.class)))
                .thenReturn(List.of(entry(id, "all")));

        faqService.create("问题", "答案", "甲，乙 ; 丙", "all", "admin");

        ArgumentCaptor<Object[]> args = ArgumentCaptor.forClass(Object[].class);
        verify(jdbcTemplate).update(anyString(), args.capture());
        assertEquals("甲,乙,丙", args.getValue()[3]);
        verify(auditService).record("admin", "CREATE_FAQ", "问题", "department=all");
    }

    @Test
    void batchDeleteRejectsWholeBatchWhenOneEntryIsOutOfScope() {
        UUID id = UUID.randomUUID();
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), eq(id)))
                .thenReturn(List.of(entry(id, "finance")));

        ResponseStatusException error = assertThrows(ResponseStatusException.class,
                () -> faqService.batchDelete(List.of(id), new UserPrincipal("dept-admin", "DEPT_ADMIN", "hr")));

        assertEquals(HttpStatus.FORBIDDEN, error.getStatusCode());
        verify(jdbcTemplate, never()).update(contains("DELETE FROM standard_answer"), any(Object[].class));
    }

    @Test
    void batchDeleteRemovesEntriesWithinScope() {
        UUID id = UUID.randomUUID();
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), eq(id)))
                .thenReturn(List.of(entry(id, "hr")));
        when(jdbcTemplate.update(contains("DELETE FROM standard_answer"), any(Object[].class))).thenReturn(1);

        FaqService.BatchDeleteResult result = faqService.batchDelete(List.of(id),
                new UserPrincipal("dept-admin", "DEPT_ADMIN", "hr"));

        assertEquals(List.of(id), result.deleted());
        assertEquals(List.of(), result.failed());
        verify(auditService).record("dept-admin", "DELETE_FAQ", String.valueOf(id), (String) null);
    }
}
