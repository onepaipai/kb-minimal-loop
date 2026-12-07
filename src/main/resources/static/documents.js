'use strict';

/* 文档管理：清单、删除、回滚与待审批列表。 */

async function loadDocuments(page) {
    docsPage = page;
    const filter = $('docsStatusFilter');
    const statusQuery = filter && filter.value ? '&status=' + encodeURIComponent(filter.value) : '';
    try {
        const data = await api('/api/documents?page=' + page + '&size=' + DOCS_PAGE_SIZE + statusQuery);
        const tbody = $('docsTable').querySelector('tbody');
        tbody.textContent = '';
        const docs = data.documents || [];
        toggleEmpty('docsEmpty', docs.length > 0);
        docs.forEach((doc) => {
            const row = document.createElement('tr');
            const select = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'doc-checkbox';
            checkbox.dataset.source = doc.source;
            const canManage = currentUser && (currentUser.role === 'ADMIN'
                || (currentUser.role === 'DEPT_ADMIN' && currentUser.department === doc.visibility));
            checkbox.disabled = !canManage;
            select.appendChild(checkbox);
            const source = document.createElement('td');
            source.textContent = doc.source;
            const chunks = document.createElement('td');
            chunks.textContent = doc.chunks;
            const visibility = document.createElement('td');
            visibility.textContent = doc.visibility;
            const statusCell = document.createElement('td');
            statusCell.appendChild(statusBadge(doc.status));
            const version = document.createElement('td');
            version.textContent = 'v' + doc.version;
            const action = document.createElement('td');
            const canDelete = canManage;
            if (doc.hasBlob) {
                const download = document.createElement('button');
                download.type = 'button';
                download.className = 'btn btn-outline-primary btn-sm';
                download.textContent = '下载';
                download.addEventListener('click', () => downloadDocument(doc.source));
                action.appendChild(download);
            }
            const preview = document.createElement('button');
            preview.type = 'button';
            preview.className = 'btn btn-outline-secondary btn-sm ms-1';
            preview.textContent = '预览';
            preview.addEventListener('click', () => previewDocument(doc.source));
            action.appendChild(preview);
            if (canDelete) {
                const del = document.createElement('button');
                del.type = 'button';
                del.className = 'btn btn-outline-danger btn-sm ms-1';
                del.textContent = '删除';
                del.addEventListener('click', () => deleteDocument(doc.source));
                action.appendChild(del);
            }
            const canApprove = canManage;
            if (canApprove && doc.version > 1) {
                const rollback = document.createElement('button');
                rollback.type = 'button';
                rollback.className = 'btn btn-outline-secondary btn-sm ms-1';
                rollback.textContent = '回滚';
                rollback.addEventListener('click', () => rollbackDocument(doc.source, doc.version));
                action.appendChild(rollback);
                const compare = document.createElement('button');
                compare.type = 'button';
                compare.className = 'btn btn-ghost-secondary btn-sm ms-1';
                compare.textContent = '版本对比';
                compare.addEventListener('click', () => openVersionCompare(doc.source, doc.version));
                action.appendChild(compare);
            }
            row.append(select, source, chunks, visibility, statusCell, version, action);
            tbody.appendChild(row);
        });
        const totalPages = Math.max(1, Math.ceil(data.total / DOCS_PAGE_SIZE));
        $('pageInfo').textContent = '第 ' + (page + 1) + ' / ' + totalPages + ' 页，共 ' + data.total + ' 篇';
        $('prevPageBtn').disabled = page <= 0;
        $('nextPageBtn').disabled = (page + 1) * DOCS_PAGE_SIZE >= data.total;
    } catch (e) {
        showMessage(e.message);
    }
}




async function deleteDocument(source) {
    if (!window.confirm('确定将「' + source + '」移入回收站吗？')) {
        return;
    }
    try {
        const result = await api('/api/document?source=' + encodeURIComponent(source), { method: 'DELETE' });
        showMessage('已移入回收站「' + source + '」，共 ' + result.deletedChunks + ' 块');
        loadDocuments(docsPage);
        if (!$('trashView').hidden) {
            loadTrash(trashPage);
        }
    } catch (e) {
        showMessage(e.message);
    }
}

/** 回滚：先取全部版本号，只剩当前版时没得回；让用户在旧版里挑一个，回滚后刷新清单。 */
async function rollbackDocument(source, currentVersion) {
    try {
        const data = await api('/api/document/versions?source=' + encodeURIComponent(source));
        const oldVersions = (data.versions || []).filter((v) => v < currentVersion);
        if (oldVersions.length === 0) {
            showMessage('「' + source + '」没有可回滚的旧版');
            return;
        }
        const input = window.prompt('可回滚到：v' + oldVersions.join('、v') + '\n输入版本号：',
            String(oldVersions[oldVersions.length - 1]));
        if (input === null) {
            return;
        }
        const version = Number.parseInt(input, 10);
        if (!oldVersions.includes(version)) {
            showMessage('版本号不对，只能选 v' + oldVersions.join('、v'));
            return;
        }
        if (!window.confirm('确定把「' + source + '」回滚到 v' + version + ' 吗？当前版将被替换。')) {
            return;
        }
        const result = await api('/api/document/rollback?source=' + encodeURIComponent(source)
            + '&version=' + version, { method: 'POST' });
        showMessage('已回滚「' + source + '」到 v' + result.version + '，共 ' + result.chunks + ' 块');
        loadDocuments(docsPage);
    } catch (e) {
        showMessage(e.message);
    }
}

/* ---------------- 待审批 ---------------- */

async function loadPending() {
    try {
        const data = await api('/api/documents?status=pending&page=0&size=100');
        const tbody = $('approvalTable').querySelector('tbody');
        tbody.textContent = '';
        const pendingDocs = data.documents || [];
        if (pendingDocs.length === 0) {
            appendEmptyRow(tbody, 6, '暂无待审批文档');
        }
        pendingDocs.forEach((doc) => {
            const row = document.createElement('tr');
            const select = document.createElement('td');
            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'approval-checkbox';
            checkbox.dataset.source = doc.source;
            select.appendChild(checkbox);
            const source = document.createElement('td');
            source.textContent = doc.source;
            const chunks = document.createElement('td');
            chunks.textContent = doc.chunks;
            const visibility = document.createElement('td');
            visibility.textContent = doc.visibility;
            const version = document.createElement('td');
            version.textContent = 'v' + doc.version;
            const action = document.createElement('td');
            const approve = document.createElement('button');
            approve.type = 'button';
            approve.className = 'btn btn-primary btn-sm me-1';
            approve.textContent = '批准';
            approve.addEventListener('click', () => reviewDocument(doc.source, 'approve'));
            const reject = document.createElement('button');
            reject.type = 'button';
            reject.className = 'btn btn-outline-danger btn-sm';
            reject.textContent = '驳回';
            reject.addEventListener('click', () => reviewDocument(doc.source, 'reject'));
            action.append(approve, reject);
            row.append(select, source, chunks, visibility, version, action);
            tbody.appendChild(row);
        });
    } catch (e) {
        showMessage(e.message);
    }
}

async function reviewDocument(source, decision) {
    try {
        let path = '/api/document/' + decision + '?source=' + encodeURIComponent(source);
        if (decision === 'reject') {
            const reason = window.prompt('请输入驳回理由（可留空）：');
            if (reason === null) {
                return;
            }
            if (reason.trim()) {
                path += '&reason=' + encodeURIComponent(reason.trim());
            }
        }
        await api(path, { method: 'POST' });
        showSuccess('「' + source + '」已' + (decision === 'approve' ? '批准发布' : '驳回'));
        loadPending();
        loadDocuments(docsPage);
    } catch (e) {
        showError(e.message);
    }
}
