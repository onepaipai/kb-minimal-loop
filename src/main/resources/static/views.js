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
    $('viewTitle').textContent = VIEW_TITLES[name] || '总览';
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

function appendEmptyRow(tbody, colspan, text) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = colspan;
    cell.className = 'table-empty';
    cell.textContent = text;
    row.appendChild(cell);
    tbody.appendChild(row);
}
