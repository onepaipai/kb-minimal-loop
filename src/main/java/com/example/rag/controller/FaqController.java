package com.example.rag.controller;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import com.example.rag.common.RequestValidation;
import com.example.rag.common.Visibility;
import com.example.rag.dto.FaqBatchDeleteRequest;
import com.example.rag.dto.FaqCreateRequest;
import com.example.rag.dto.FaqUpdateRequest;
import com.example.rag.security.DepartmentScope;
import com.example.rag.security.UserPrincipal;
import com.example.rag.service.FaqService;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** 标准答案（置顶 FAQ）管理接口：命中后问答直接返回，不走检索。 管理员管全部，部门管理员只管本部门的（all 全员的归管理员）。 */
@RestController
@RequestMapping("/api/faq")
public class FaqController {

    private final FaqService faqService;

    public FaqController(FaqService faqService) {
        this.faqService = faqService;
    }

    /** 新建标准答案：question 与 answer 必填且有长度上限；部门管理员强制生效部门为本部门，管理员默认 all。 */
    @PostMapping
    @PreAuthorize("hasRole('ADMIN') or hasRole('DEPT_ADMIN')")
    public FaqService.FaqEntry create(@RequestBody FaqCreateRequest request) {
        request = RequestValidation.requireBody(request);
        if (request.getQuestion() == null || request.getQuestion().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "question 不能为空");
        }
        if (request.getQuestion().length() > 200) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "question 最长 200 字");
        }
        if (request.getAnswer() == null || request.getAnswer().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "answer 不能为空");
        }
        if (request.getAnswer().length() > 5000) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "answer 最长 5000 字");
        }
        if (request.getKeywords() != null && request.getKeywords().length() > 200) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "keywords 最长 200 字");
        }
        UserPrincipal caller = DepartmentScope.requireCurrentUser();
        String department = resolveManageDepartment(caller, request.getDepartment());
        return faqService.create(request.getQuestion(), request.getAnswer(),
                request.getKeywords(), department, caller.username());
    }

    /** 标准答案清单：管理员看全部，部门管理员只看本部门的。 */
    @GetMapping
    @PreAuthorize("hasRole('ADMIN') or hasRole('DEPT_ADMIN')")
    public List<FaqService.FaqEntry> list() {
        UserPrincipal caller = DepartmentScope.requireCurrentUser();
        String department = null;
        if (!caller.isAdmin()) {
            department = caller.department();
        }
        return faqService.list(department);
    }

    /** 修改标准答案：answer/keywords/department/enabled 为 null 的不更新；部门管理员改不了别的部门的。 */
    @PutMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN') or hasRole('DEPT_ADMIN')")
    public FaqService.FaqEntry update(@PathVariable UUID id, @RequestBody FaqUpdateRequest request) {
        request = RequestValidation.requireBody(request);
        UserPrincipal caller = DepartmentScope.requireCurrentUser();
        faqService.requireCanManage(caller, faqService.get(id).department());
        String department = null;
        if (request.getDepartment() != null) {
            department = resolveManageDepartment(caller, request.getDepartment());
        }
        return faqService.update(id, request.getAnswer(), request.getKeywords(),
                department, request.getEnabled(), caller.username());
    }

    /** 删除标准答案：部门管理员删不了别的部门的。 */
    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN') or hasRole('DEPT_ADMIN')")
    public Map<String, Object> delete(@PathVariable UUID id) {
        UserPrincipal caller = DepartmentScope.requireCurrentUser();
        faqService.requireCanManage(caller, faqService.get(id).department());
        return java.util.Map.of("deleted", faqService.delete(id, caller));
    }

    /** 批量删标准答案：先统一校验全部行级权限，任一越权整体 403；再逐条删（非原子）。 */
    @PostMapping("/batch-delete")
    @PreAuthorize("hasRole('ADMIN') or hasRole('DEPT_ADMIN')")
    public Map<String, Object> batchDelete(@RequestBody FaqBatchDeleteRequest request) {
        request = RequestValidation.requireBody(request);
        UserPrincipal caller = DepartmentScope.requireCurrentUser();
        List<UUID> validatedIds = RequestValidation.requireIds(request.getIds());
        FaqService.BatchDeleteResult result = faqService.batchDelete(validatedIds, caller);
        return java.util.Map.of("requested", validatedIds.size(),
                "deleted", result.deleted().stream().map(String::valueOf).toList(),
                "failed", result.failed());
    }

    /** 生效部门解析：管理员可指定任意合法代号（留空 all）；部门管理员强制本部门。 */
    private String resolveManageDepartment(UserPrincipal caller, String requested) {
        if (caller.isDeptAdmin()) {
            return caller.department();
        }
        if (requested == null || requested.isBlank()) {
            return Visibility.ALL;
        }
        return Visibility.normalize(requested);
    }

}
