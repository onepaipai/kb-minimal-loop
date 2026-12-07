package com.example.rag.security;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class DepartmentScopeTest {

    private static final UserPrincipal ADMIN = new UserPrincipal("admin", "ADMIN", null);
    private static final UserPrincipal HR_USER = new UserPrincipal("zhang", "USER", "hr");

    @Test
    void adminCanQueryAnyDepartment() {
        assertEquals("finance", DepartmentScope.effectiveDepartment(ADMIN, "finance"));
    }

    @Test
    void userDefaultsToOwnDepartment() {
        assertEquals("hr", DepartmentScope.effectiveDepartment(HR_USER, null));
    }

    @Test
    void userCannotQueryOtherDepartment() {
        assertThrows(ResponseStatusException.class,
                () -> DepartmentScope.effectiveDepartment(HR_USER, "finance"));
    }

    @Test
    void uploadBlockedForOtherDepartment() {
        assertThrows(ResponseStatusException.class,
                () -> DepartmentScope.checkUploadVisibility(HR_USER, "finance"));
    }

    @Test
    void uploadAllowedForOwnDepartmentAndAll() {
        DepartmentScope.checkUploadVisibility(HR_USER, "hr");
        DepartmentScope.checkUploadVisibility(HR_USER, "all");
        DepartmentScope.checkUploadVisibility(ADMIN, "finance");
    }

    @Test
    void managementScopeForAdminWithoutDepartmentIsUnrestricted() {
        assertNull(DepartmentScope.managementDepartment(ADMIN, null));
    }

    @Test
    void managementScopeForAdminWithDepartmentKeepsThatDepartment() {
        assertEquals("finance", DepartmentScope.managementDepartment(ADMIN, "finance"));
    }

    @Test
    void managementScopeForDeptAdminIsOwnDepartment() {
        assertEquals("hr", DepartmentScope.managementDepartment(HR_USER, null));
        assertEquals("hr", DepartmentScope.managementDepartment(HR_USER, "hr"));
    }

    @Test
    void managementScopeRejectsOtherDepartmentForDeptUser() {
        assertThrows(ResponseStatusException.class,
                () -> DepartmentScope.managementDepartment(HR_USER, "finance"));
    }

    @Test
    void managementScopeForUserWithoutDepartmentIsPublicOnly() {
        UserPrincipal plainUser = new UserPrincipal("li", "USER", null);
        assertEquals("all", DepartmentScope.managementDepartment(plainUser, null));
        assertEquals("all", DepartmentScope.managementDepartment(plainUser, "all"));
    }

    @Test
    void managementScopeRejectsDepartmentForUserWithoutDepartment() {
        UserPrincipal plainUser = new UserPrincipal("li", "USER", null);
        assertThrows(ResponseStatusException.class,
                () -> DepartmentScope.managementDepartment(plainUser, "finance"));
    }

    @Test
    void managementScopeForAnonymousUserIsPublicOnly() {
        assertEquals("all", DepartmentScope.managementDepartment(null, null));
    }
}
