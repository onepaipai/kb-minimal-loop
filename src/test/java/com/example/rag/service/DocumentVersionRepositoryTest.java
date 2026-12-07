package com.example.rag.service;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 可见范围的 SQL 拼接：department 为 null 表示不限范围（管理员未指定部门），SQL 不带可见性条件；
 * 指定部门时看全员可见加该部门。用 mock 的 JdbcTemplate 只看生成的 SQL，不碰真实库。
 */
@ExtendWith(MockitoExtension.class)
class DocumentVersionRepositoryTest {

    @Mock
    private JdbcTemplate jdbcTemplate;

    private DocumentVersionRepository repository() {
        return new DocumentVersionRepository(jdbcTemplate);
    }

    /** 捕获列表查询实际执行的 SQL。 */
    private String capturedListSql() {
        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(jdbcTemplate).query(sql.capture(), any(RowMapper.class), any(Object[].class));
        return sql.getValue();
    }

    @Test
    void unrestrictedDocumentQueryHasNoVisibilityCondition() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());

        repository().listDocuments(null, 0, 20, null, true);

        // SELECT 列表本身带 visibility 列，这里只断言没有可见性过滤条件
        assertFalse(capturedListSql().contains("visibility IN"));
        assertFalse(capturedListSql().contains("visibility ="));
    }

    @Test
    void departmentDocumentQueryFiltersByVisibility() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());

        repository().listDocuments("hr", 0, 20, null, true);

        String sql = capturedListSql();
        assertTrue(sql.contains("dv.visibility IN (?, ?)"));
    }

    @Test
    void unrestrictedTrashQueryHasNoVisibilityCondition() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());

        repository().listTrash(null, 0, 20);

        // SELECT 列表本身带 visibility 列，这里只断言没有可见性过滤条件
        assertFalse(capturedListSql().contains("visibility IN"));
        assertFalse(capturedListSql().contains("visibility ="));
    }

    @Test
    void departmentTrashQueryFiltersByVisibility() {
        when(jdbcTemplate.query(anyString(), any(RowMapper.class), any(Object[].class))).thenReturn(List.of());

        repository().listTrash("hr", 0, 20);

        String sql = capturedListSql();
        assertTrue(sql.contains("dv.visibility IN (?, ?)"));
    }
}
