'use strict';

/* 运营与系统管理：用户、通知、API 密钥、部门与审计日志。 */

async function loadUsers() {
    try {
        const users = await api('/api/admin/users');
        const tbody = $('usersTable').querySelector('tbody');
        tbody.textContent = '';
        if (users.length === 0) {
            appendEmptyRow(tbody, 4, '暂无用户');
        }
        users.forEach((user) => {
            const row = document.createElement('tr');
            const name = document.createElement('td');
            name.textContent = user.username;
            const role = document.createElement('td');
            role.appendChild(roleBadge(user.role));
            const department = document.createElement('td');
            department.textContent = user.department || '—';
            const created = document.createElement('td');
            created.textContent = formatTime(user.createdAt);
            row.append(name, role, department, created);
            tbody.appendChild(row);
        });
    } catch (e) {
        showError(e.message);
    }
}

/* ---------------- 通知 ---------------- */

async function loadNotifications(page) {
    notifPage = page;
    try {
        const data = await api('/api/notifications?page=' + page + '&size=' + DOCS_PAGE_SIZE);
        const listEl = $('notifList');
        listEl.textContent = '';
        const notifications = data.notifications || [];
        if (notifications.length === 0) {
            const empty = document.createElement('li');
            empty.className = 'list-group-item table-empty';
            empty.textContent = '暂无通知';
            listEl.appendChild(empty);
        }
        notifications.forEach((n) => {
            const item = document.createElement('li');
            item.className = 'list-group-item' + (n.read ? '' : ' list-group-item-warning');
            if (!n.read) {
                item.style.cursor = 'pointer';
            }
            const title = document.createElement('div');
            title.className = 'item-title';
            title.textContent = (n.read ? '' : '● ') + n.title;
            const body = document.createElement('div');
            body.className = 'item-meta';
            body.textContent = n.body || '';
            const time = document.createElement('div');
            time.className = 'item-meta';
            time.textContent = n.createdAt ? formatTime(n.createdAt) : '';
            item.append(title, body, time);
            if (!n.read) {
                item.addEventListener('click', async () => {
                    await api('/api/notifications/' + n.id + '/read', { method: 'POST' });
                    loadNotifications(notifPage);
                });
            }
            listEl.appendChild(item);
        });
        const totalPages = Math.max(1, Math.ceil(data.total / DOCS_PAGE_SIZE));
        $('notifPageInfo').textContent = '第 ' + (page + 1) + ' / ' + totalPages + ' 页，共 ' + data.total + ' 条，未读 ' + data.unread + ' 条';
        $('prevNotifBtn').disabled = page <= 0;
        $('nextNotifBtn').disabled = (page + 1) * DOCS_PAGE_SIZE >= data.total;
        refreshNotifBadge();
    } catch (e) {
        showError(e.message);
    }
}

/** 未读角标：侧栏“通知”和手机底部 Tab 各一个；只读未读数，失败时静默（不打扰主流程）。 */
async function refreshNotifBadge() {
    try {
        const data = await api('/api/notifications?page=0&size=1');
        const text = data.unread > 99 ? '99+' : String(data.unread);
        $('notifBadge').hidden = !data.unread;
        $('notifBadge').textContent = text;
        $('tabNotifBadge').hidden = !data.unread;
        $('tabNotifBadge').textContent = text;
    } catch (e) {
        // 忽略
    }
}

/* ---------------- API 密钥 ---------------- */

async function loadApiKeys() {
    try {
        const keys = await api('/api/admin/api-keys');
        const tbody = $('apiKeysTable').querySelector('tbody');
        tbody.textContent = '';
        if (keys.length === 0) {
            appendEmptyRow(tbody, 8, '暂无 API 密钥');
        }
        keys.forEach((k) => {
            const row = document.createElement('tr');
            const name = document.createElement('td');
            name.textContent = k.name;
            const owner = document.createElement('td');
            owner.textContent = k.username;
            const scope = document.createElement('td');
            scope.appendChild(softBadge(k.scope === 'ask' ? '仅问答' : '全部', k.scope === 'ask' ? 'bg-blue-lt' : 'bg-secondary-lt'));
            const expires = document.createElement('td');
            expires.textContent = k.expiresAt ? formatTime(k.expiresAt) : '永久';
            const created = document.createElement('td');
            created.textContent = formatTime(k.createdAt);
            const lastUsed = document.createElement('td');
            lastUsed.textContent = k.lastUsedAt ? formatTime(k.lastUsedAt) : '从未使用';
            const status = document.createElement('td');
            if (k.revoked) {
                status.appendChild(softBadge('已吊销', 'bg-red-lt'));
            } else if (k.expiresAt && new Date(k.expiresAt) <= new Date()) {
                status.appendChild(softBadge('已过期', 'bg-warning-lt'));
            } else {
                status.appendChild(softBadge('有效', 'bg-success-lt'));
            }
            const action = document.createElement('td');
            if (!k.revoked) {
                const revoke = document.createElement('button');
                revoke.type = 'button';
                revoke.className = 'btn btn-outline-danger btn-sm';
                revoke.textContent = '吊销';
                revoke.addEventListener('click', () => revokeApiKey(k.id, k.name));
                action.appendChild(revoke);
            }
            row.append(name, owner, scope, expires, created, lastUsed, status, action);
            tbody.appendChild(row);
        });
    } catch (e) {
        showError(e.message);
    }
}

async function revokeApiKey(id, name) {
    const ok = await kbAsk({
        title: '吊销密钥',
        message: '确定吊销密钥「' + name + '」吗？吊销后用它调接口会报 401，且不能恢复。',
        okText: '吊销',
        danger: true,
    });
    if (!ok) {
        return;
    }
    try {
        await api('/api/admin/api-keys/' + id, { method: 'DELETE' });
        showSuccess('密钥「' + name + '」已吊销');
        loadApiKeys();
    } catch (e) {
        showError(e.message);
    }
}


async function loadDepartments() {
    try {
        const departments = await api('/api/admin/departments');
        const tbody = $('departmentsTable').querySelector('tbody');
        tbody.textContent = '';
        if (departments.length === 0) {
            appendEmptyRow(tbody, 4, '暂无部门');
        }
        departments.forEach((dept) => {
            const row = document.createElement('tr');
            const code = document.createElement('td');
            code.textContent = dept.code;
            const name = document.createElement('td');
            name.textContent = dept.name;
            const parent = document.createElement('td');
            parent.textContent = dept.parentCode || '—';
            const action = document.createElement('td');
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'btn btn-outline-danger btn-sm';
            del.textContent = '删除';
            del.addEventListener('click', () => deleteDepartment(dept.code));
            action.appendChild(del);
            row.append(code, name, parent, action);
            tbody.appendChild(row);
        });
        // 部门代号填进各处“可见性/部门”输入框的候选列表：不用手敲代号，也免得敲错凭空建出新部门
        const options = $('deptOptions');
        options.textContent = '';
        departments.forEach((dept) => {
            const option = document.createElement('option');
            option.value = dept.code;
            option.label = dept.name;
            options.appendChild(option);
        });
    } catch (e) {
        showError(e.message);
    }
}

async function deleteDepartment(code) {
    const ok = await kbAsk({
        title: '删除部门',
        message: '确定删除部门「' + code + '」吗？仍有文档挂在这个部门下时删不掉。',
        okText: '删除',
        danger: true,
    });
    if (!ok) {
        return;
    }
    try {
        await api('/api/admin/departments?code=' + encodeURIComponent(code), { method: 'DELETE' });
        showSuccess('部门已删除');
        loadDepartments();
    } catch (e) {
        showError(e.message);
    }
}

async function loadAuditLogs(page) {
    auditPage = page;
    try {
        const data = await api('/api/admin/audit-logs?page=' + page + '&size=20');
        const tbody = $('auditTable').querySelector('tbody');
        tbody.textContent = '';
        const logs = data.logs || [];
        if (logs.length === 0) {
            appendEmptyRow(tbody, 5, '暂无审计日志');
        }
        logs.forEach((entry) => {
            const row = document.createElement('tr');
            const time = document.createElement('td');
            time.textContent = formatTime(entry.createdAt);
            const user = document.createElement('td');
            user.textContent = entry.username;
            const action = document.createElement('td');
            action.appendChild(auditBadge(entry.action));
            const target = document.createElement('td');
            target.textContent = entry.target || '—';
            const detail = document.createElement('td');
            detail.textContent = entry.detail || '—';
            row.append(time, user, action, target, detail);
            tbody.appendChild(row);
        });
        const totalPages = Math.max(1, Math.ceil(data.total / 20));
        $('auditPageInfo').textContent = '第 ' + (page + 1) + ' / ' + totalPages + ' 页，共 ' + data.total + ' 条';
        $('prevAuditBtn').disabled = page <= 0;
        $('nextAuditBtn').disabled = (page + 1) * 20 >= data.total;
    } catch (e) {
        showError(e.message);
    }
}

/* ---------------- 知识条目（在线撰写） ---------------- */

function statusText(status) {
    if (status === 'pending') {
        return '待审批';
    }
    if (status === 'rejected') {
        return '已驳回';
    }
    return '已发布';
}
