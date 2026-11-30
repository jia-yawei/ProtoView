/**
 * @file archive-mgr.js
 * @brief ProtoView 协议归档、升版与版本还原管理引擎 (ArchiveManager)
 */
(function(global) {
    'use strict';

    const ProtoView = global.ProtoView || {};
    global.ProtoView = ProtoView;

    const showToast = ProtoView.showToast || global.showToast || function(msg, type) {
        if (ProtoView.Utils && ProtoView.Utils.showToast) ProtoView.Utils.showToast(msg, type);
        else console.log(`[Toast ${type || 'info'}]: ${msg}`);
    };

    const ArchiveManager = {
        ensureProtocolVersion(proto) {
            if (!proto) return null;
            if (!proto.version) proto.version = 'v1.0';
            if (!Array.isArray(proto.archivedVersions)) {
                proto.archivedVersions = [];
                if (Array.isArray(proto.versions) && proto.versions.length > 0) {
                    proto.versions.forEach(v => {
                        if (v.snapshot) {
                            proto.archivedVersions.push({
                                version: v.version || 'v1.0',
                                archivedAt: v.createdAt || Date.now(),
                                comment: v.comment || '',
                                data: v.snapshot
                            });
                        }
                    });
                }
            }

            const hasArchiveRecord = (proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion);
            if (proto.isArchived === undefined) {
                proto.isArchived = Boolean(proto.lifecycleStatus === 'released' || hasArchiveRecord);
            }
            if (hasArchiveRecord && !proto.lastArchivedVersion) {
                proto.lastArchivedVersion = (proto.archivedVersions[0] && proto.archivedVersions[0].version) || proto.version || 'v1.0';
            }
            if (proto.hasUnarchivedChanges === undefined) {
                proto.hasUnarchivedChanges = Boolean(hasArchiveRecord && !proto.isArchived);
            }
            return proto;
        },

        getVersionDisplayInfo(proto) {
            if (!proto) {
                return {
                    versionText: 'v1.0',
                    baseVersion: 'v1.0',
                    isArchived: false,
                    isModified: false,
                    hasArchiveRecord: false,
                    statusLabel: '未归档',
                    statusClass: 'not-archived',
                    versionPillClass: 'proto-version-pill',
                    tooltip: '未归档协议'
                };
            }
            this.ensureProtocolVersion(proto);

            const hasArchiveRecord = (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion);
            const lastVer = proto.lastArchivedVersion || (proto.archivedVersions && proto.archivedVersions[0] ? proto.archivedVersions[0].version : null);

            if (!hasArchiveRecord) {
                const curVer = proto.version || 'v1.0';
                return {
                    versionText: curVer,
                    baseVersion: curVer,
                    isArchived: false,
                    isModified: false,
                    hasArchiveRecord: false,
                    canArchive: true,
                    archiveBtnText: '归档',
                    archiveBtnIcon: 'fa-box-archive',
                    archiveBtnClass: 'dense-btn',
                    statusLabel: '未归档',
                    statusClass: 'not-archived',
                    versionPillClass: 'proto-version-pill',
                    tooltip: `当前协议尚未归档（版本 ${curVer}）：日常保存不强制升版，点击可直接归档`
                };
            }

            const baseVer = lastVer || proto.version || 'v1.0';
            const hasRealChanges = this.hasChangesAgainstArchived(proto);

            if (hasRealChanges) {
                return {
                    versionText: `${baseVer} (修改中)`,
                    baseVersion: baseVer,
                    isArchived: false,
                    isModified: true,
                    hasArchiveRecord: true,
                    canArchive: true,
                    archiveBtnText: '升版归档',
                    archiveBtnIcon: 'fa-box-archive',
                    archiveBtnClass: 'dense-btn-primary',
                    statusLabel: '修改中',
                    statusClass: 'not-archived has-modifications',
                    versionPillClass: 'proto-version-pill is-modified',
                    tooltip: `基于已归档 ${baseVer} 的未归档工作副本：存在未归档修改，点击升版归档`
                };
            }

            proto.isArchived = true;
            proto.hasUnarchivedChanges = false;
            const formalVer = proto.version || baseVer || 'v1.0';
            return {
                versionText: formalVer,
                baseVersion: formalVer,
                isArchived: true,
                isModified: false,
                hasArchiveRecord: true,
                canArchive: false,
                archiveBtnText: '已归档',
                archiveBtnIcon: 'fa-check',
                archiveBtnClass: 'dense-btn-disabled',
                statusLabel: '已归档',
                statusClass: 'is-archived',
                versionPillClass: 'proto-version-pill',
                tooltip: `当前协议已归档 [${formalVer}] 且未发生任何改动，无需重复归档`
            };
        },

        markProtocolModified(proto) {
            if (!proto) return;
            this.ensureProtocolVersion(proto);
            const hasArchiveRecord = (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion);
            if (hasArchiveRecord) {
                if (!proto.lastArchivedVersion && proto.archivedVersions[0]) {
                    proto.lastArchivedVersion = proto.archivedVersions[0].version;
                }
                proto.isArchived = false;
                proto.hasUnarchivedChanges = true;
            }
        },

        isArchived(proto) {
            return Boolean(proto && proto.isArchived && !proto.hasUnarchivedChanges);
        },

        hasChangesAgainstArchived(proto) {
            if (!proto) return false;
            this.ensureProtocolVersion(proto);
            const hasArchiveRecord = (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion);
            if (!hasArchiveRecord) return false;
            if (proto.isArchived && !proto.hasUnarchivedChanges) return false;

            const archivedData = this.getLastArchivedData(proto);
            if (!archivedData) return false;

            const curClean = this._extractCleanData(proto);
            const archClean = this._extractCleanData(archivedData);
            const normCur = Object.assign({}, curClean, { version: '__NORM_VER__' });
            const normArch = Object.assign({}, archClean, { version: '__NORM_VER__' });

            try {
                const engine = ProtoView.DiffEngine || global.DiffEngine;
                if (engine && engine.compareProtocols) {
                    const report = engine.compareProtocols(normArch, normCur);
                    const realDetails = (report.details || []).filter(d => d.prop !== '版本号');
                    return realDetails.length > 0;
                }
            } catch (e) {
                console.warn('比对协议变动异常:', e);
            }
            return false;
        },

        recommendNextVersion(ver) {
            const str = String(ver || 'v1.0').trim();
            const clean = str.replace(/^[vV]/, '');
            const parts = clean.split('.').map(p => parseInt(p, 10) || 0);
            if (parts.length >= 2) parts[parts.length - 1] += 1;
            else if (parts.length === 1) parts.push(1);
            else parts.push(1, 0);
            return 'v' + parts.join('.');
        },

        _extractCleanData(proto) {
            try {
                const copy = JSON.parse(JSON.stringify(proto));
                delete copy.archivedVersions;
                delete copy.versions;
                delete copy.hasUnarchivedChanges;
                delete copy.isArchived;
                delete copy.lastArchivedVersion;
                delete copy.lifecycleStatus;
                delete copy.updatedAt;
                delete copy.createdAt;
                delete copy._cloudUpdated;
                delete copy._cloudKey;
                delete copy._fromCloud;
                delete copy.author;
                delete copy.comment;
                return copy;
            } catch (e) {
                return Object.assign({}, proto);
            }
        },

        getLastArchivedData(proto) {
            if (!proto) return null;
            this.ensureProtocolVersion(proto);
            if (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) {
                const rec = proto.archivedVersions[0];
                return rec ? (rec.data || rec) : null;
            }
            return null;
        },

        async revertToArchived(protoIdOrProto) {
            let proto = protoIdOrProto;
            if (typeof protoIdOrProto === 'string' || typeof protoIdOrProto === 'number') {
                if (window.dbHelper && typeof window.dbHelper.getProtocol === 'function') {
                    proto = await window.dbHelper.getProtocol(protoIdOrProto);
                }
            }
            if (!proto) {
                showToast('未找到协议数据', 'error');
                return false;
            }

            this.ensureProtocolVersion(proto);
            const archivedData = this.getLastArchivedData(proto);
            if (!archivedData) {
                showToast('当前协议暂无可还原的历史归档版本', 'warning');
                return false;
            }

            const baseVer = proto.lastArchivedVersion || (proto.archivedVersions[0] && proto.archivedVersions[0].version) || 'v1.0';
            const confirmed = await (ProtoView.showConfirm ? ProtoView.showConfirm({
                title: '放弃未归档修改并还原',
                icon: 'fa-rotate-left',
                type: 'danger',
                message: `确认放弃所有未归档修改，将通信协议「${proto.name}」还原到基准版本 [${baseVer}] 吗？`,
                detail: '此操作将撤销自上次归档以来的所有改动，恢复到最近一次正式归档的纯净基准。',
                confirmText: '确认还原',
                cancelText: '取消'
            }) : Promise.resolve(confirm(`确认放弃所有未归档修改，将通信协议「${proto.name}」还原到已归档版本 [${baseVer}] 吗？`)));
            if (!confirmed) return false;

            const id = proto.id;
            const archivedVersions = proto.archivedVersions;
            const cloudKey = proto._cloudKey;
            const restored = JSON.parse(JSON.stringify(archivedData));
            Object.keys(proto).forEach(k => {
                if (k !== 'id' && k !== 'archivedVersions' && k !== '_cloudKey') delete proto[k];
            });
            Object.assign(proto, restored);
            proto.id = id;
            proto.archivedVersions = archivedVersions;
            if (cloudKey) proto._cloudKey = cloudKey;
            proto.version = baseVer;
            proto.lastArchivedVersion = baseVer;
            proto.isArchived = true;
            proto.hasUnarchivedChanges = false;
            proto.lifecycleStatus = 'released';
            proto._cloudUpdated = Date.now();

            if (ProtoView.DraftManager && typeof ProtoView.DraftManager.clearDraft === 'function') {
                ProtoView.DraftManager.clearDraft(proto);
            }

            await this.persistProtocol(proto);
            showToast(`已成功还原到已归档版本 [${baseVer}]！`, 'success');
            this.refreshActiveViews(proto);
            return true;
        },

        compareWithArchived(protoIdOrProto) {
            if (!global.openProtocolDiffModal) return;
            if (protoIdOrProto && typeof protoIdOrProto === 'object') {
                global.openProtocolDiffModal(protoIdOrProto, null);
            } else if (protoIdOrProto) {
                global.openProtocolDiffModal(`cur_${protoIdOrProto}`, null);
            }
        },

        async archiveProtocol(proto, newVersion = null, commitComment = '') {
            if (!proto) return false;
            this.ensureProtocolVersion(proto);
            if (newVersion && newVersion.trim()) proto.version = newVersion.trim();

            const curUser = (ProtoView.Auth && ProtoView.Auth.getCurrentUser) ? ProtoView.Auth.getCurrentUser() : null;
            const authorName = curUser ? (curUser.name || curUser.username) : '工程师';
            const cleanData = this._extractCleanData(proto);

            const isFirstArchive = (!proto.archivedVersions || proto.archivedVersions.length === 0);
            const defaultComment = isFirstArchive ? `初始发布基准版本 [${proto.version}]` : `归档升级至版本 [${proto.version}]`;
            const finalComment = (commitComment && commitComment.trim()) ? commitComment.trim() : defaultComment;

            const archiveRecord = {
                version: proto.version,
                archivedAt: Date.now(),
                author: authorName,
                comment: finalComment,
                summary: [],
                data: cleanData
            };

            const existingIdx = proto.archivedVersions.findIndex(v => v.version === proto.version);
            if (existingIdx !== -1) proto.archivedVersions[existingIdx] = archiveRecord;
            else proto.archivedVersions.unshift(archiveRecord);

            proto.isArchived = true;
            proto.hasUnarchivedChanges = false;
            proto.lastArchivedVersion = proto.version;
            proto.lifecycleStatus = 'released';
            proto.updatedAt = new Date().toISOString();
            proto._cloudUpdated = Date.now();

            if (ProtoView.DraftManager && typeof ProtoView.DraftManager.clearDraft === 'function') {
                ProtoView.DraftManager.clearDraft(proto);
            }

            const syncTarget = (target) => {
                if (target && String(target.id) === String(proto.id)) {
                    target.version = proto.version;
                    target.lastArchivedVersion = proto.version;
                    target.isArchived = true;
                    target.hasUnarchivedChanges = false;
                    target.lifecycleStatus = 'released';
                    target.archivedVersions = proto.archivedVersions;
                    target.updatedAt = proto.updatedAt;
                    target._cloudUpdated = proto._cloudUpdated;
                }
            };
            syncTarget(window.currentArincProtocol);
            syncTarget(window.currentSerialProtocol);
            syncTarget(window.currentCanProtocol);

            if (ProtoView.ActiveSession && typeof ProtoView.ActiveSession.set === 'function') {
                ProtoView.ActiveSession.set(proto);
            }
            if (ProtoView.VersionManager && ProtoView.VersionManager.currentProto && String(ProtoView.VersionManager.currentProto.id) === String(proto.id)) {
                ProtoView.VersionManager.currentProto = proto;
            }

            const arincDraftBanner = document.getElementById('arinc-draft-banner');
            if (arincDraftBanner) arincDraftBanner.style.display = 'none';
            const serialDraftBanner = document.getElementById('serial-draft-banner');
            if (serialDraftBanner) serialDraftBanner.style.display = 'none';

            await this.persistProtocol(proto);
            return true;
        },

        async unarchiveProtocol(protoIdOrProto) {
            let proto = protoIdOrProto;
            if (typeof protoIdOrProto === 'string' || typeof protoIdOrProto === 'number') {
                if (window.dbHelper && typeof window.dbHelper.getProtocol === 'function') {
                    proto = await window.dbHelper.getProtocol(protoIdOrProto);
                }
            }
            if (!proto) {
                showToast('未找到协议数据', 'error');
                return false;
            }

            this.ensureProtocolVersion(proto);
            const hasArchiveRecord = (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion) || Boolean(proto.isArchived);
            if (!hasArchiveRecord) {
                showToast(`协议「${proto.name || '当前协议'}」当前尚未归档，无需取出`, 'info');
                return false;
            }

            const curVer = proto.lastArchivedVersion || proto.version || 'v1.0';
            const confirmed = await (ProtoView.showConfirm ? ProtoView.showConfirm({
                title: '放弃归档确认',
                icon: 'fa-box-open',
                type: 'warning',
                message: `确认放弃归档并将协议「${proto.name}」[${curVer}] 取出为未归档状态吗？`,
                detail: '取出后，该协议将恢复为「未归档」自由编辑状态，原有的归档状态与冻结记录将被清除，但当前协议的所有报文和字段内容会完整保留。',
                confirmText: '确认放弃归档',
                cancelText: '取消'
            }) : Promise.resolve(confirm(`确认放弃归档并将协议「${proto.name}」[${curVer}] 取出为未归档状态吗？`)));
            if (!confirmed) return false;

            proto.isArchived = false;
            proto.hasUnarchivedChanges = false;
            proto.lastArchivedVersion = '';
            proto.lifecycleStatus = 'draft';
            proto.archivedVersions = [];
            if (Array.isArray(proto.versions)) proto.versions = [];
            proto.updatedAt = new Date().toISOString();
            proto._cloudUpdated = Date.now();

            const syncTarget = (target) => {
                if (target && String(target.id) === String(proto.id)) {
                    target.isArchived = false;
                    target.hasUnarchivedChanges = false;
                    target.lastArchivedVersion = '';
                    target.lifecycleStatus = 'draft';
                    target.archivedVersions = [];
                    if (Array.isArray(target.versions)) target.versions = [];
                    target.updatedAt = proto.updatedAt;
                    target._cloudUpdated = proto._cloudUpdated;
                }
            };
            syncTarget(window.currentArincProtocol);
            syncTarget(window.currentSerialProtocol);
            syncTarget(window.currentCanProtocol);
            syncTarget(window.currentViewerProtocol);

            if (ProtoView.ActiveSession && typeof ProtoView.ActiveSession.set === 'function') {
                ProtoView.ActiveSession.set(proto);
            }

            await this.persistProtocol(proto);
            showToast(`已放弃归档，协议「${proto.name}」已取出为未归档状态`, 'success');
            this.refreshActiveViews(proto);
            return true;
        },

        async handleArchiveClick(protoIdOrProto) {
            let proto = protoIdOrProto;
            if (typeof protoIdOrProto === 'string' || typeof protoIdOrProto === 'number') {
                if (window.dbHelper && typeof window.dbHelper.getProtocol === 'function') {
                    proto = await window.dbHelper.getProtocol(protoIdOrProto);
                }
            }
            if (!proto) {
                showToast('未找到协议数据', 'error');
                return;
            }

            this.ensureProtocolVersion(proto);
            const hasArchiveRecord = (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion);

            if (!hasArchiveRecord) {
                const curVer = proto.version || 'v1.0';
                const confirmed = await (ProtoView.showConfirm ? ProtoView.showConfirm({
                    title: '首次归档正式基准版本',
                    icon: 'fa-box-archive',
                    type: 'archive',
                    message: `确认将通信协议「${proto.name}」首次归档为正式版本 [${curVer}] 吗？`,
                    detail: '归档后，此版本将作为正式规范基准冻结保存。日常保存不会影响此基线；后续若作实质修改将自动标记为“修改中”，再次归档时系统将引导您规范升版。',
                    confirmText: `确认归档为 [${curVer}]`,
                    cancelText: '暂不归档'
                }) : Promise.resolve(confirm(`确认将通信协议「${proto.name}」首次归档为正式版本 [${curVer}] 吗？`)));

                if (confirmed) {
                    await this.archiveProtocol(proto, curVer);
                    showToast(`协议「${proto.name}」已成功首次归档为正式版本 [${proto.version}]！`, 'success');
                    this.refreshActiveViews(proto);
                }
                return;
            }

            if (!this.hasChangesAgainstArchived(proto)) {
                const baseVer = proto.lastArchivedVersion || (proto.archivedVersions && proto.archivedVersions[0] ? proto.archivedVersions[0].version : proto.version) || 'v1.0';
                showToast(`通信协议「${proto.name || '当前协议'}」当前已归档为正式版本 [${baseVer}]，且未发生任何改动，无需重复归档！`, 'warning');
                return false;
            }

            openProtocolArchiveModal(proto);
        },

        async persistProtocol(proto) {
            try {
                if (window.dbHelper && typeof window.dbHelper.saveProtocol === 'function') {
                    await window.dbHelper.saveProtocol(proto);
                }
                if (ProtoView.DraftManager && typeof ProtoView.DraftManager.saveProtocolDirectly === 'function') {
                    await ProtoView.DraftManager.saveProtocolDirectly(proto);
                }
                if (ProtoView.Events && typeof ProtoView.Events.emit === 'function') {
                    ProtoView.Events.emit('protocol:saved', proto);
                }
            } catch (e) {
                console.error("持久化协议失败:", e);
            }
        },

        refreshActiveViews(proto) {
            if (window.loadProtocols) window.loadProtocols();
            if (ProtoView.VersionManager) {
                ProtoView.VersionManager.currentProto = proto;
                const versionView = document.getElementById('protocol-version-view');
                if (versionView && versionView.classList.contains('active')) {
                    ProtoView.VersionManager.loadProtocol(proto);
                }
            }

            const arincView = document.getElementById('arinc429-view');
            if (arincView && arincView.classList.contains('active')) {
                if (window.loadArincProtocolIntoEditor) window.loadArincProtocolIntoEditor(proto.id || proto);
            }

            const serialView = document.getElementById('serial-view');
            if (serialView && serialView.classList.contains('active')) {
                if (window.loadSerialProtocolIntoEditor) window.loadSerialProtocolIntoEditor(proto.id || proto);
            }

            const canView = document.getElementById('can-view');
            if (canView && canView.classList.contains('active')) {
                if (window.loadCanProtocolIntoEditor) window.loadCanProtocolIntoEditor(proto.id || proto);
            }

            const viewerView = document.getElementById('protocol-viewer-view');
            if (viewerView && viewerView.classList.contains('active')) {
                if (window.openProtocolViewer) window.openProtocolViewer(proto.id || proto);
            }
        }
    };

    function openProtocolArchiveModal(proto) {
        if (!proto) return;
        ArchiveManager.ensureProtocolVersion(proto);

        const hasArchiveRecord = (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) || Boolean(proto.lastArchivedVersion);
        if (hasArchiveRecord && !ArchiveManager.hasChangesAgainstArchived(proto)) {
            const baseVer = proto.lastArchivedVersion || (proto.archivedVersions && proto.archivedVersions[0] ? proto.archivedVersions[0].version : proto.version) || 'v1.0';
            showToast(`通信协议「${proto.name || '当前协议'}」当前已归档为正式版本 [${baseVer}]，且未发生任何改动，无需重复归档！`, 'warning');
            return;
        }

        const modal = document.getElementById('protocol-archive-modal');
        if (!modal) return;

        const nameEl = document.getElementById('archive-modal-proto-name');
        if (nameEl) nameEl.textContent = proto.name || '通信协议';

        const baseVer = proto.lastArchivedVersion || (proto.archivedVersions && proto.archivedVersions[0] ? proto.archivedVersions[0].version : proto.version) || 'v1.0';
        const curVerEl = document.getElementById('archive-current-ver');
        if (curVerEl) curVerEl.textContent = baseVer;

        const nextVerInput = document.getElementById('archive-next-ver-input');
        if (nextVerInput) nextVerInput.value = ArchiveManager.recommendNextVersion(baseVer);

        const commentInput = document.getElementById('archive-comment-input');
        if (commentInput) commentInput.value = '';

        const form = document.getElementById('protocol-archive-form');
        form.onsubmit = async (e) => {
            e.preventDefault();
            const newVer = nextVerInput ? nextVerInput.value.trim() : '';
            const comment = commentInput ? commentInput.value.trim() : '';
            if (!newVer) {
                showToast('请输入有效的版本号', 'warning');
                return;
            }
            if (newVer === baseVer) {
                showToast(`该协议已归档过 [${baseVer}]，修改后再次归档必须升版（不能使用原版本号）`, 'warning');
                return;
            }

            await ArchiveManager.archiveProtocol(proto, newVer, comment);
            modal.classList.remove('active');
            showToast(`协议已成功升版为 [${newVer}] 并完成归档！`, 'success');
            ArchiveManager.refreshActiveViews(proto);

            const versionView = document.getElementById('protocol-version-view');
            if (versionView && versionView.classList.contains('active') && ProtoView.VersionManager) {
                ProtoView.VersionManager.loadProtocol(proto);
            }
        };

        modal.classList.add('active');
    }

    ProtoView.ArchiveManager = ArchiveManager;
    global.handleProtocolArchive = (proto) => ArchiveManager.handleArchiveClick(proto);
    global.handleProtocolUnarchive = (proto) => ArchiveManager.unarchiveProtocol(proto);
    global.unarchiveProtocol = (proto) => ArchiveManager.unarchiveProtocol(proto);
    global.revertProtocolToArchived = (proto) => ArchiveManager.revertToArchived(proto);
    global.openProtocolArchiveModal = openProtocolArchiveModal;
    global.openProtocolSnapshotModal = (proto) => ArchiveManager.handleArchiveClick(proto);

})(window);
