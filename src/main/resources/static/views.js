'use strict';

/* 视图切换与通用渲染辅助：状态徽章、空状态与表格行追加。 */

/* ---------------- 视图切换 ---------------- */

const VIEW_TITLES = { dashboard: '总览', chat: '问答', manage: '文档管理', trash: '回收站', entries: '知识条目',
    faq: '标准答案', notifications: '通知', approval: '审批', miss: '未命中问题', departments: '部门管理',
    audit: '审计日志', admin: '用户管理', apikeys: 'API 密钥', password: '改密码', starred: '我的收藏' };

function showView(name) {
    $('dashboardView').hidden = name !== 'dashboard';
    $('chatView').hidden = name !== 'chat';
    $('manageView').hidden = name !== 'manage';
    $('trashView').hidden = name !== 'trash';
    $('entriesView').hidden = name !== 'entries';
    $('faqView').hidden = name !== 'faq';
    $('notificationsView').hidden = name !== 'notifications';
    $('approvalView').hidden = name !== 'approval';
    $('missView').hidden = name !== 'miss';
    $('departmentsView').hidden = name !== 'departments';
    $('auditView').hidden = name !== 'audit';
    $('adminView').hidden = name !== 'admin';
    $('apikeysView').hidden = name !== 'apikeys';
    $('passwordView').hidden = name !== 'password';
    $('starredView').hidden = name !== 'starred';
    document.querySelectorAll('.sidebar-link, .tab-link').forEach((link) => {
        link.classList.toggle('active', link.dataset.view === name);
    });
    const title = VIEW_TITLES[name] || '总览';
    $('viewTitle').textContent = title;
    document.title = title + ' · 企业知识库';
    // 手机端问答页把“新对话”放在顶栏，不必拉开侧栏
    $('chatNewBtn').hidden = name !== 'chat';
    $('appView').classList.remove('sidebar-open');
    $('menuBtn').setAttribute('aria-expanded', 'false');
    if (name === 'dashboard') {
        loadDashboard();
    } else if (name === 'notifications') {
        loadNotifications(notifPage);
    } else if (name === 'trash') {
        loadTrash(trashPage);
    } else if (name === 'approval') {
        loadPending();
    } else if (name === 'entries') {
        loadEntries();
        loadTagOptions();
    } else if (name === 'starred') {
        loadStarred();
    } else if (name === 'faq') {
        loadFaqs();
    } else if (name === 'miss') {
        loadMissStats();
    } else if (name === 'departments') {
        loadDepartments();
    } else if (name === 'audit') {
        loadAuditLogs(auditPage);
    } else if (name === 'apikeys') {
        loadApiKeys();
    }
    // 视图隐藏时滚动位置不会更新，切回问答要重新定位到最新一条
    if (name === 'chat') {
        scrollMessagesToBottom();
    }
}

/* ---------------- 文档清单 / 上传 / 用户 ---------------- */

/** 文档状态统一 Badge：pending 待审批、rejected 已驳回、其余按已发布显示。 */
function statusBadge(status) {
    const badge = document.createElement('span');
    const labels = { pending: '待审批', rejected: '已驳回' };
    const classes = { pending: 'bg-warning-lt', rejected: 'bg-red-lt' };
    badge.className = 'badge ' + (classes[status] || 'bg-success-lt');
    badge.textContent = labels[status] || '已发布';
    return badge;
}

/** 空状态提示：rows 为空时显示占位说明，否则隐藏。 */
function toggleEmpty(emptyId, hasRows) {
    const empty = $(emptyId);
    if (empty) {
        empty.hidden = hasRows;
    }
}

function roleBadge(role) {
    const badge = document.createElement('span');
    const classes = { ADMIN: 'bg-blue-lt', DEPT_ADMIN: 'bg-purple-lt', EDITOR: 'bg-yellow-lt', USER: 'bg-secondary-lt' };
    badge.className = 'badge ' + (classes[role] || 'bg-secondary-lt');
    badge.textContent = role || '—';
    return badge;
}

function enabledBadge(enabled, activeText, inactiveText) {
    const badge = document.createElement('span');
    badge.className = 'badge ' + (enabled ? 'bg-success-lt' : 'bg-secondary-lt');
    badge.textContent = enabled ? activeText : inactiveText;
    return badge;
}

function softBadge(text, className) {
    const badge = document.createElement('span');
    badge.className = 'badge ' + (className || 'bg-secondary-lt');
    badge.textContent = text || '—';
    return badge;
}

/** 审计动作统一成中文 Badge：失败与删除类红色，账号权限类黄色，其余中性；取值与后端 Codes 一一对应。 */
function auditBadge(action) {
    const labels = {
        LOGIN: '登录', LOGIN_FAILED: '登录失败', OIDC_LOGIN: '企业登录', REFRESH: '续期令牌', CHANGE_PASSWORD: '改密码',
        UPLOAD: '上传文档', DELETE_DOC: '删除文档', RESTORE_DOC: '恢复文档', PURGE_DOC: '永久删除', ROLLBACK: '回滚版本',
        VISIBILITY: '改可见性', ASK: '提问', BOT_ASK: '机器人提问', SEARCH: '检索', SEARCH_GROUPED: '分组检索',
        CREATE_USER: '建用户', UPDATE_USER: '改用户', CREATE_API_KEY: '建密钥', REVOKE_API_KEY: '吊销密钥',
        CREATE_ENTRY: '写知识条目', UPDATE_ENTRY: '改知识条目', DELETE_ENTRY: '删知识条目',
        CREATE_FAQ: '建标准答案', UPDATE_FAQ: '改标准答案', DELETE_FAQ: '删标准答案',
    };
    const danger = ['LOGIN_FAILED', 'DELETE_DOC', 'PURGE_DOC', 'REVOKE_API_KEY', 'DELETE_ENTRY', 'DELETE_FAQ'];
    const warning = ['CHANGE_PASSWORD', 'UPDATE_USER', 'CREATE_USER', 'CREATE_API_KEY', 'VISIBILITY', 'ROLLBACK'];
    let tone = 'bg-secondary-lt';
    if (danger.includes(action)) {
        tone = 'bg-red-lt';
    } else if (warning.includes(action)) {
        tone = 'bg-warning-lt';
    }
    return softBadge(labels[action] || action, tone);
}

/** 时间统一显示成浏览器本地时间（YYYY-MM-DD HH:mm:ss）。后端给的是 ISO 时间串，
    直接截取在服务器与浏览器时区不一致时会差出一个时区。 */
function formatTime(value) {
    if (!value) {
        return '—';
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return String(value).slice(0, 19).replace('T', ' ');
    }
    const pad = (part) => String(part).padStart(2, '0');
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
        + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

function appendEmptyRow(tbody, colspan, text) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = colspan;
    cell.className = 'table-empty';
    cell.textContent = text;
    row.appendChild(cell);
    tbody.appendChild(row);
}

/* ---------------- 表格勾选联动 ---------------- */

const BATCH_BUTTONS = [
    { rows: '.doc-checkbox', buttons: ['batchVisibilityBtn', 'batchDeleteDocsBtn'] },
    { rows: '.trash-checkbox', buttons: ['batchRestoreTrashBtn', 'batchPurgeTrashBtn'] },
    { rows: '.approval-checkbox', buttons: ['batchApproveBtn', 'batchRejectBtn'] },
    { rows: '.entry-checkbox', buttons: ['batchDeleteEntriesBtn'] },
    { rows: '.faq-checkbox', buttons: ['batchDeleteFaqBtn'] },
    { rows: '.session-checkbox', buttons: ['batchDeleteSessionsBtn'] },
];

/** 勾选联动：某类行复选框有勾选时才亮起对应批量按钮。列表渲染完、勾选变化后都要调一次。 */
function syncBatchButtons() {
    BATCH_BUTTONS.forEach((group) => {
        const selected = document.querySelector(group.rows + ':checked') !== null;
        group.buttons.forEach((id) => {
            $(id).disabled = !selected;
        });
    });
}

/** 表头全选框跟随行复选框：没有可勾选的行就禁用，全部勾上为选中，勾了一部分为半选。 */
function syncSelectAll(tableId) {
    const all = $(tableId).querySelector('.select-all');
    if (!all) {
        return;
    }
    const selectable = Array.from($(tableId).querySelectorAll('tbody input[type="checkbox"]')).filter((box) => !box.disabled);
    const checked = selectable.filter((box) => box.checked);
    all.disabled = selectable.length === 0;
    all.checked = selectable.length > 0 && checked.length === selectable.length;
    all.indeterminate = checked.length > 0 && checked.length < selectable.length;
}

/** 列表渲染完后统一调：重置表头全选框，并按当前勾选刷新批量按钮。 */
function tableRendered(tableId) {
    syncSelectAll(tableId);
    syncBatchButtons();
}
