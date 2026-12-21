package com.example.rag.common;

/** 公共业务码值字典：跨文件复用的状态、角色与审计动作。局部算法常量留在各自类内。 */
public final class Codes {

    private Codes() {
    }

    // 文档审批状态
    public static final String DOC_PENDING = "pending";
    public static final String DOC_APPROVED = "approved";
    public static final String DOC_REJECTED = "rejected";

    // 角色
    public static final String ROLE_ADMIN = "ADMIN";
    public static final String ROLE_DEPT_ADMIN = "DEPT_ADMIN";
    public static final String ROLE_EDITOR = "EDITOR";
    public static final String ROLE_USER = "USER";

    // 审计动作：登录
    public static final String AUDIT_LOGIN = "LOGIN";
    public static final String AUDIT_LOGIN_FAILED = "LOGIN_FAILED";
    public static final String AUDIT_OIDC_LOGIN = "OIDC_LOGIN";
    public static final String AUDIT_REFRESH = "REFRESH";
    public static final String AUDIT_CHANGE_PASSWORD = "CHANGE_PASSWORD";

    // 审计动作：文档
    public static final String AUDIT_UPLOAD = "UPLOAD";
    public static final String AUDIT_DELETE_DOC = "DELETE_DOC";
    public static final String AUDIT_RESTORE_DOC = "RESTORE_DOC";
    public static final String AUDIT_PURGE_DOC = "PURGE_DOC";
    public static final String AUDIT_ROLLBACK = "ROLLBACK";
    public static final String AUDIT_VISIBILITY = "VISIBILITY";

    // 审计动作：问答与检索
    public static final String AUDIT_ASK = "ASK";
    public static final String AUDIT_BOT_ASK = "BOT_ASK";
    public static final String AUDIT_SEARCH = "SEARCH";
    public static final String AUDIT_SEARCH_GROUPED = "SEARCH_GROUPED";

    // 审计动作：用户与密钥
    public static final String AUDIT_CREATE_USER = "CREATE_USER";
    public static final String AUDIT_UPDATE_USER = "UPDATE_USER";
    public static final String AUDIT_CREATE_API_KEY = "CREATE_API_KEY";
    public static final String AUDIT_REVOKE_API_KEY = "REVOKE_API_KEY";

    // 审计动作：知识条目
    public static final String AUDIT_CREATE_ENTRY = "CREATE_ENTRY";
    public static final String AUDIT_UPDATE_ENTRY = "UPDATE_ENTRY";
    public static final String AUDIT_DELETE_ENTRY = "DELETE_ENTRY";

    // 审计动作：标准答案
    public static final String AUDIT_CREATE_FAQ = "CREATE_FAQ";
    public static final String AUDIT_UPDATE_FAQ = "UPDATE_FAQ";
    public static final String AUDIT_DELETE_FAQ = "DELETE_FAQ";
}
