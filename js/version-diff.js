/**
 * @file version-diff.js
 * @brief ProtoView 通信协议版本管理中心与时间轴对比视图 (VersionManager)
 * 依赖: diff-engine.js (ProtoView.DiffEngine), archive-mgr.js (ProtoView.ArchiveManager)
 */

(function(global) {
    'use strict';

    const ProtoView = global.ProtoView || {};
    global.ProtoView = ProtoView;

    const ArchiveManager = ProtoView.ArchiveManager;
    const DiffEngine = ProtoView.DiffEngine;

    const escapeHTML = ProtoView.escapeHTML || global.escapeHTML || function(s) {
        if (!s) return '';
        return String(s).replace(/[&<>"']/g, m => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[m]);
    };

    const showToast = ProtoView.showToast || global.showToast || function(msg, type) {
        if (ProtoView.Utils && ProtoView.Utils.showToast) ProtoView.Utils.showToast(msg, type);
        else console.log(`[Toast ${type || 'info'}]: ${msg}`);
    };

    // ========================================================
    // VersionManager: Git 风格通信协议版本管理中心引擎
    // ========================================================
    const VersionManager = {
        currentProto: null,
        historyNodes: [],
        selectedIndex: 0,
        activeTab: 'diff', // 'diff' | 'spec'
        allProtocols: [],
        pickerSearchQuery: '',
        pickerBusFilter: 'all',
        pickerMultiOnly: true,
        pickerEventsBound: false,

        // 代理 ArchiveManager 确保协议具备归档与版本字段
        ensureProtocolVersion(proto) {
            return ArchiveManager.ensureProtocolVersion(proto);
        },

        // 计算协议的版本演进状态 (支撑用户诉求：单版本协议过滤与提示)
        getProtocolVersionMeta(proto) {
            if (!proto) return { totalVersions: 0, archivedCount: 0, isModified: false, hasEvolution: false, isSingleVersion: true, badgeText: '无版本', badgeClass: 'vm-pill-single' };
            ArchiveManager.ensureProtocolVersion(proto);
            const archivedCount = Array.isArray(proto.archivedVersions) ? proto.archivedVersions.length : 0;
            const isModified = ArchiveManager.hasChangesAgainstArchived(proto);

            // 多版本演进条件：归档版本 > 1，或者已归档 1 次且当前产生了未归档修改副本
            const hasEvolution = (archivedCount > 1) || (archivedCount === 1 && isModified);
            const totalVersions = (archivedCount === 0 ? 1 : archivedCount) + (isModified && archivedCount > 0 ? 1 : 0);

            let badgeText = '';
            let badgeClass = '';
            if (archivedCount > 1) {
                badgeText = `${archivedCount} 个已归档版${isModified ? ' + 修改中' : ''}`;
                badgeClass = 'vm-pill-multi';
            } else if (archivedCount === 1 && isModified) {
                badgeText = `2 个版本 (修改中)`;
                badgeClass = 'vm-pill-modifying';
            } else if (archivedCount === 1) {
                badgeText = `1 个版本 (初始基准)`;
                badgeClass = 'vm-pill-single';
            } else {
                badgeText = `单版本 (未归档草稿)`;
                badgeClass = 'vm-pill-single';
            }

            return {
                totalVersions,
                archivedCount,
                isModified,
                hasEvolution,
                isSingleVersion: !hasEvolution,
                badgeText,
                badgeClass
            };
        },

        /**
         * 判定当前协议处于哪种版本管理状态 (用户核心诉求：极简四态前置决策机)
         * State A: 'UNARCHIVED' - 尚未进行正式归档（草稿态，暂未进行版本管理）
         * State B: 'SINGLE_INITIAL' - 已归档但仅有一版初始基准，且无未归档改动（无正式变更历程）
         * State C: 'UNARCHIVED_MODIFIED' - 已归档过，但当前有未归档修改（正在比对：最新正式归档 vs 当前工作副本）
         * State D: 'MULTI_EVOLUTION' - 具备多版正式归档演进（正常时间轴与任意两版对比）
         */
        determineProtocolVersionState(proto) {
            if (!proto) return 'UNARCHIVED';
            ArchiveManager.ensureProtocolVersion(proto);
            const archived = Array.isArray(proto.archivedVersions) ? proto.archivedVersions : [];
            const hasArchiveRecord = archived.length > 0 || Boolean(proto.lastArchivedVersion);

            // Case A: 从未归档 (新协议草稿)
            if (!hasArchiveRecord && !proto.isArchived) {
                return 'UNARCHIVED';
            }

            // 精准判定是否存在实质未归档改动
            const hasRealChanges = ArchiveManager.hasChangesAgainstArchived(proto);
            if (!hasRealChanges && proto.isArchived) {
                proto.hasUnarchivedChanges = false;
            }

            // Case C: 曾归档过，且当前存在未归档实质改动 (正在比对：最新正式归档 vs 当前工作副本)
            if (hasRealChanges) {
                return 'UNARCHIVED_MODIFIED';
            }

            // Case B: 仅归档了 1 版，且没有未归档修改 (初始单版本基准规范)
            if (archived.length <= 1) {
                return 'SINGLE_INITIAL';
            }

            // Case D: 有多版归档演进 (两版以上已归档快照)
            return 'MULTI_EVOLUTION';
        },

        // 渲染状态看板：State A (未归档草稿) 或 State B (初始单版本基准)
        renderStateBoard(state, proto) {
            const container = document.getElementById('vm-state-board-container');
            if (!container || !proto) return;

            const isArinc = proto.type === 'ARINC429';

            if (state === 'UNARCHIVED') {
                container.innerHTML = `
                    <div class="vm-state-board-wrap">
                        <div class="vm-state-board state-unarchived">
                            <div class="vm-sb-header">
                                <div class="vm-sb-icon-wrapper">
                                    <div class="vm-sb-icon-box unarchived">
                                        <i class="fa-solid fa-drafting-compass"></i>
                                    </div>
                                </div>
                                <div class="vm-sb-badge-pill unarchived">
                                    <i class="fa-solid fa-pen-nib"></i> 研制草拟阶段 · 自由编辑无约束
                                </div>
                                <h3 class="vm-sb-title">当前协议尚未归档，暂未建立版本基线</h3>
                                <p class="vm-sb-desc">
                                    通信协议在研制初期支持随时自由保存与修改，不受版本锁限制。待阶段性通信规范趋于稳定或具备提审交付条件时，在工作台中点击「归档」即可固化生成首个正式生效的基准规范版本 (如 v1.0)。
                                </p>
                            </div>

                            <div class="vm-sb-pipeline">
                                <div class="vm-sb-step-card">
                                    <div class="vm-sb-step-header">
                                        <span class="vm-sb-step-num">01</span>
                                        <i class="fa-solid fa-sliders vm-sb-step-icon"></i>
                                    </div>
                                    <div class="vm-sb-step-body">
                                        <h4 class="vm-sb-step-title">自由设计与调试</h4>
                                        <p class="vm-sb-step-desc">在编辑工作台中随时增删数据包、配置标号字与物理量信号字段，自动保存实时草稿。</p>
                                    </div>
                                    <div class="vm-sb-step-connector"><i class="fa-solid fa-chevron-right"></i></div>
                                </div>

                                <div class="vm-sb-step-card highlight">
                                    <div class="vm-sb-step-header">
                                        <span class="vm-sb-step-num">02</span>
                                        <i class="fa-solid fa-box-archive vm-sb-step-icon"></i>
                                    </div>
                                    <div class="vm-sb-step-body">
                                        <h4 class="vm-sb-step-title">首次归档生效</h4>
                                        <p class="vm-sb-step-desc">在工作台顶部点击「归档」按钮，冻结当前设计，建立首个不可变基准快照 (如 v1.0)。</p>
                                    </div>
                                    <div class="vm-sb-step-connector"><i class="fa-solid fa-chevron-right"></i></div>
                                </div>

                                <div class="vm-sb-step-card">
                                    <div class="vm-sb-step-header">
                                        <span class="vm-sb-step-num">03</span>
                                        <i class="fa-solid fa-code-compare vm-sb-step-icon"></i>
                                    </div>
                                    <div class="vm-sb-step-body">
                                        <h4 class="vm-sb-step-title">自动开启版本追踪</h4>
                                        <p class="vm-sb-step-desc">后续在此基准上的修改均由系统自动进行语义差异对比、变更追踪与受控升版。</p>
                                    </div>
                                </div>
                            </div>

                            <div class="vm-sb-actions">
                                <button type="button" class="btn btn-primary vm-sb-btn-main" id="btn-sb-goto-workbench">
                                    <i class="fa-solid fa-arrow-up-right-from-square"></i> 进入编辑工作台 (进行设计与归档)
                                </button>
                                <button type="button" class="btn btn-secondary vm-sb-btn-sub" id="btn-sb-goto-viewer">
                                    <i class="fa-solid fa-book-open"></i> 只读查阅协议规范
                                </button>
                            </div>
                        </div>
                    </div>
                `;

                const btnWorkbench = document.getElementById('btn-sb-goto-workbench');
                if (btnWorkbench) {
                    btnWorkbench.onclick = () => {
                        if (isArinc) {
                            if (typeof window.openArincProtocol === 'function') window.openArincProtocol(proto);
                            else if (typeof window.switchToView === 'function') window.switchToView('arinc429-view');
                        } else {
                            if (typeof window.openSerialProtocol === 'function') window.openSerialProtocol(proto);
                            else if (typeof window.switchToView === 'function') window.switchToView('serial-view');
                        }
                    };
                }
                const btnViewer = document.getElementById('btn-sb-goto-viewer');
                if (btnViewer) {
                    btnViewer.onclick = () => {
                        if (typeof window.openProtocolViewer === 'function') window.openProtocolViewer(proto);
                        else if (typeof window.switchToView === 'function') window.switchToView('protocol-viewer-view');
                    };
                }
            } else if (state === 'SINGLE_INITIAL') {
                const curVer = proto.version || 'v1.0';
                container.innerHTML = `
                    <div class="vm-state-board-wrap">
                        <div class="vm-state-board state-single-initial">
                            <div class="vm-sb-header">
                                <div class="vm-sb-icon-wrapper">
                                    <div class="vm-sb-icon-box initial">
                                        <i class="fa-solid fa-circle-check"></i>
                                    </div>
                                </div>
                                <div class="vm-sb-badge-pill initial">
                                    <i class="fa-solid fa-shield-halved"></i> 初始基准规范 · 冻结正式生效
                                </div>
                                <h3 class="vm-sb-title">该协议当前为初始基准版本 [${escapeHTML(curVer)}]，暂无版本差异</h3>
                                <p class="vm-sb-desc">
                                    当前通信协议已作为初始规范基准完成归档，且目前尚未产生后续修改或版本演进。版本管理核心用于追踪不同版本或改动工作副本间的具体差异，当前暂无需对比的变更内容。
                                </p>
                            </div>

                            <div class="vm-sb-pipeline">
                                <div class="vm-sb-step-card">
                                    <div class="vm-sb-step-header">
                                        <span class="vm-sb-step-num">01</span>
                                        <i class="fa-solid fa-pen-ruler vm-sb-step-icon"></i>
                                    </div>
                                    <div class="vm-sb-step-body">
                                        <h4 class="vm-sb-step-title">按需修改协议</h4>
                                        <p class="vm-sb-step-desc">进入编辑工作台增删改数据包、标号字或调整物理量信号字段参数。</p>
                                    </div>
                                    <div class="vm-sb-step-connector"><i class="fa-solid fa-chevron-right"></i></div>
                                </div>

                                <div class="vm-sb-step-card">
                                    <div class="vm-sb-step-header">
                                        <span class="vm-sb-step-num">02</span>
                                        <i class="fa-solid fa-code-compare vm-sb-step-icon"></i>
                                    </div>
                                    <div class="vm-sb-step-body">
                                        <h4 class="vm-sb-step-title">即时差异对比</h4>
                                        <p class="vm-sb-step-desc">一旦产生改动，版本管理即刻生成工作副本与已归档基准的语义差异对比。</p>
                                    </div>
                                    <div class="vm-sb-step-connector"><i class="fa-solid fa-chevron-right"></i></div>
                                </div>

                                <div class="vm-sb-step-card highlight-initial">
                                    <div class="vm-sb-step-header">
                                        <span class="vm-sb-step-num">03</span>
                                        <i class="fa-solid fa-box-archive vm-sb-step-icon"></i>
                                    </div>
                                    <div class="vm-sb-step-body">
                                        <h4 class="vm-sb-step-title">受控升版归档</h4>
                                        <p class="vm-sb-step-desc">确认改动后正式升版归档（如升至 v1.1），自动建立不可变版本演进时间轴。</p>
                                    </div>
                                </div>
                            </div>

                            <div class="vm-sb-actions">
                                <button type="button" class="btn btn-primary vm-sb-btn-main" id="btn-sb-goto-workbench">
                                    <i class="fa-solid fa-pen-ruler"></i> 进入编辑工作台修改协议
                                </button>
                                <button type="button" class="btn btn-secondary vm-sb-btn-sub" id="btn-sb-goto-viewer">
                                    <i class="fa-solid fa-book-open"></i> 只读查阅规范规格书
                                </button>
                            </div>
                        </div>
                    </div>
                `;

                const btnWorkbench = document.getElementById('btn-sb-goto-workbench');
                if (btnWorkbench) {
                    btnWorkbench.onclick = () => {
                        if (isArinc) {
                            if (typeof window.openArincProtocol === 'function') window.openArincProtocol(proto);
                            else if (typeof window.switchToView === 'function') window.switchToView('arinc429-view');
                        } else {
                            if (typeof window.openSerialProtocol === 'function') window.openSerialProtocol(proto);
                            else if (typeof window.switchToView === 'function') window.switchToView('serial-view');
                        }
                    };
                }
                const btnViewer = document.getElementById('btn-sb-goto-viewer');
                if (btnViewer) {
                    btnViewer.onclick = () => {
                        if (typeof window.openProtocolViewer === 'function') window.openProtocolViewer(proto);
                        else if (typeof window.switchToView === 'function') window.switchToView('protocol-viewer-view');
                    };
                }
            }
        },

        // 格式化时间与相对时间
        formatTime(ts) {
            if (!ts) return '-';
            const d = new Date(ts);
            if (isNaN(d.getTime())) return String(ts);
            const now = Date.now();
            const diffSec = Math.floor((now - d.getTime()) / 1000);
            if (diffSec < 60) return '刚刚';
            if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
            if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
            if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        },

        // 从协议中解构出 Git-like 完整时间轴节点
        buildHistoryNodes(proto) {
            if (!proto) return [];
            ArchiveManager.ensureProtocolVersion(proto);

            const nodes = [];
            const isModified = ArchiveManager.hasChangesAgainstArchived(proto);
            if (!isModified) {
                if (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) {
                    proto.isArchived = true;
                }
                proto.hasUnarchivedChanges = false;
            }
            const curUser = (ProtoView.Auth && ProtoView.Auth.getCurrentUser) ? ProtoView.Auth.getCurrentUser() : null;
            const currentAuthor = curUser ? (curUser.name || curUser.username) : '工程师';

            // 1. 如果存在未归档的修改中工作副本，构建 HEAD (Working Copy) 节点
            if (isModified) {
                const baseVer = proto.lastArchivedVersion || (proto.archivedVersions && proto.archivedVersions[0] ? proto.archivedVersions[0].version : 'v1.0');
                nodes.push({
                    id: `working_${proto.id || 'curr'}`,
                    version: `${baseVer} (修改中副本)`,
                    rawVersion: baseVer,
                    isWorkingCopy: true,
                    isBaseline: false,
                    isArchived: false,
                    author: currentAuthor,
                    timestamp: proto.updatedAt ? new Date(proto.updatedAt).getTime() : Date.now(),
                    comment: '包含尚未归档发布的本地最新修改（待升版归档）',
                    data: ArchiveManager._extractCleanData(proto),
                    summary: []
                });
            }

            // 2. 依次加载历史已归档版本节点 (从最新到最旧)
            if (Array.isArray(proto.archivedVersions) && proto.archivedVersions.length > 0) {
                proto.archivedVersions.forEach((av, idx) => {
                    const isLatestArchived = (idx === 0);
                    let cleanComment = av.comment || (isLatestArchived ? '当前正式基准版本' : '历史正式归档版本');
                    // 净化历史中存留的冗长自动生成文本描述 (如“协议版本号由 v1.1 变更为 v1.2; 标号字...”)
                    if (cleanComment && (cleanComment.includes('变更为') || cleanComment.includes('改为【') || cleanComment.includes('处变更'))) {
                        cleanComment = isLatestArchived ? `正式发布基准 [${av.version || proto.version}]` : `归档升级至版本 [${av.version || '历史版本'}]`;
                    }
                    nodes.push({
                        id: `archived_${proto.id || 'p'}_${idx}`,
                        archiveIndex: idx,
                        version: av.version || `v1.${proto.archivedVersions.length - idx}`,
                        rawVersion: av.version || 'v1.0',
                        isWorkingCopy: false,
                        isBaseline: isLatestArchived && !isModified,
                        isArchived: true,
                        author: av.author || (av.data && av.data.updatedBy) || '主控工程师',
                        timestamp: av.archivedAt || av.createdAt || Date.now(),
                        comment: cleanComment,
                        data: av.data || av,
                        summary: []
                    });
                });
            } else {
                // 若从未归档且无修改副本，构建唯一的初始基准版本
                if (nodes.length === 0) {
                    nodes.push({
                        id: `init_${proto.id || 'curr'}`,
                        version: proto.version || 'v1.0',
                        rawVersion: proto.version || 'v1.0',
                        isWorkingCopy: false,
                        isBaseline: true,
                        isArchived: false,
                        author: currentAuthor,
                        timestamp: proto.createdAt ? new Date(proto.createdAt).getTime() : Date.now(),
                        comment: '初始创建的规范基准版本',
                        data: ArchiveManager._extractCleanData(proto),
                        summary: []
                    });
                }
            }

            // 3. 计算每个版本与其前驱版本 (Parent) 之间的差异摘要 (基于四层嵌套 Diff 引擎统一统计口径)
            for (let i = 0; i < nodes.length; i++) {
                const node = nodes[i];
                const parent = (i + 1 < nodes.length) ? nodes[i + 1] : null;
                if (parent && DiffEngine && DiffEngine.compareProtocols) {
                    try {
                        const rep = DiffEngine.compareProtocols(parent.data, node.data);
                        node.diffSummary = rep.summarySentences || [];
                        node.diffDetails = rep.details || [];
                        node.diffReport = rep;
                        const s = rep.summary || {};
                        node.modifiedLabels = (s.totalModifiedLabels || 0) + (s.totalAddedLabels || 0) + (s.totalDeletedLabels || 0);
                        node.involvedSignals = s.totalSignalsInvolved || 0;
                        node.attrChanges = s.totalAttributeChanges || 0;
                        node.breakingCount = s.breakingChangesCount || 0;
                        node.nonBreakingCount = s.nonBreakingChangesCount || 0;
                        node.diffCount = node.attrChanges;
                    } catch (e) {
                        node.diffSummary = [];
                        node.diffDetails = [];
                        node.diffCount = 0;
                        node.modifiedLabels = 0;
                        node.involvedSignals = 0;
                        node.attrChanges = 0;
                        node.breakingCount = 0;
                        node.nonBreakingCount = 0;
                    }
                } else {
                    node.diffSummary = ['初始版本，建立了通信规范基线'];
                    node.diffDetails = [];
                    node.diffCount = 0;
                    node.modifiedLabels = 0;
                    node.involvedSignals = 0;
                    node.attrChanges = 0;
                    node.breakingCount = 0;
                    node.nonBreakingCount = 0;
                }
            }

            return nodes;
        },

        // 打开通信协议版本管理中心 (一级主工作台视图，严格以具体协议为入口)
        async openView(protoIdOrProto = null, preferVersion = null) {
            // 记录当前活跃视图，供「返回」按钮精准退回上一级页面 (工作台 / 查阅 / 协议列表)
            const currentActiveView = document.querySelector('.view-section.active');
            if (currentActiveView && currentActiveView.id !== 'protocol-version-view') {
                this.returnViewId = currentActiveView.id;
            } else if (!this.returnViewId) {
                this.returnViewId = 'protocol-view';
            }

            // 1. 切换至 protocol-version-view 视图 (触发侧边栏自动收缩)
            if (typeof window.switchToView === 'function') {
                window.switchToView('protocol-version-view');
            }

            // 2. 加载系统中所有协议
            let all = [];
            try {
                if (window.dbHelper && typeof window.dbHelper.getAllProtocols === 'function') {
                    all = await window.dbHelper.getAllProtocols();
                }
            } catch (e) {
                console.warn('获取协议列表异常:', e);
            }

            // 3. 确认当前选中的目标协议 (严格保持最新内存态，杜绝陈旧快照)
            const activeWorkingProto = (window.currentArincProtocol && window.currentArincProtocol.id)
                ? window.currentArincProtocol
                : ((window.currentSerialProtocol && window.currentSerialProtocol.id)
                    ? window.currentSerialProtocol
                    : (window.currentViewerProtocol && window.currentViewerProtocol.id ? window.currentViewerProtocol : null));

            let targetId = null;
            if (protoIdOrProto) {
                targetId = (typeof protoIdOrProto === 'object') ? protoIdOrProto.id : protoIdOrProto;
            } else if (activeWorkingProto && activeWorkingProto.id) {
                targetId = activeWorkingProto.id;
            } else if (this.currentProto && this.currentProto.id) {
                targetId = this.currentProto.id;
            }

            let targetProto = null;
            if (targetId) {
                // 优先从活跃工作台协议获取最新内存态 (含未归档修改或刚归档的最新版本)
                if (activeWorkingProto && String(activeWorkingProto.id) === String(targetId)) {
                    targetProto = activeWorkingProto;
                } else {
                    targetProto = all.find(p => String(p.id) === String(targetId)) || null;
                }
            }

            // 若仍未定位到，回退选择当前工作台协议或协议列表首个
            if (!targetProto) {
                targetProto = activeWorkingProto || (protoIdOrProto && typeof protoIdOrProto === 'object' ? protoIdOrProto : null) || all[0];
            }

            if (!targetProto) {
                alert('请先选择或创建一个通信协议后再查看版本对比。');
                if (typeof window.switchToView === 'function') {
                    window.switchToView(this.returnViewId || 'protocol-view');
                }
                return;
            }

            // 将活跃协议数据同步回 all 列表
            if (targetProto && targetProto.id) {
                const existingIdx = all.findIndex(p => String(p.id) === String(targetProto.id));
                if (existingIdx !== -1) {
                    all[existingIdx] = targetProto;
                } else {
                    all.unshift(targetProto);
                }
            }
            this.allProtocols = all;
            this.currentProto = targetProto;

            // 4. 初始化顶栏与操作按钮
            this.initToolbarControls();

            // 5. 初始化左侧目录过滤控制与拖拽调整手柄
            this.initCatalogControls();
            this.initResizer();

            // 6. 载入目标协议与执行双栏 Diff
            this.loadProtocol(targetProto, preferVersion);
        },

        // 从视图路由切换时调用 (如左侧边栏导航点击)
        async initView() {
            const activeId = (window.currentArincProtocol && window.currentArincProtocol.id)
                || (window.currentSerialProtocol && window.currentSerialProtocol.id)
                || (this.currentProto && this.currentProto.id)
                || null;
            await this.openView(activeId);
        },

        // 向后兼容 openModal (直接平滑路由至主界面视图)
        async openModal(protoIdOrProto = null, preferVersion = null) {
            await this.openView(protoIdOrProto, preferVersion);
        },

        // 废弃旧全局协议选择器交互
        updatePickerTrigger() {},
        initProtocolPicker() {},
        openProtocolPicker() {},
        closeProtocolPicker() {},
        renderProtocolPickerList() {},

        // 初始化顶栏协议切换与快捷跳转按钮
        initToolbarControls() {
            // 顶栏「返回」按钮：精准退回上一级页面 (工作台 / 查阅 / 我的协议)
            const btnBack = document.getElementById('btn-vm-back');
            if (btnBack) {
                const returnId = this.returnViewId || 'protocol-view';
                let backLabel = '我的协议';
                let backTitle = '返回我的协议';
                if (returnId === 'arinc429-view' || returnId === 'serial-view' || returnId === 'can-view') {
                    backLabel = '工作台';
                    backTitle = '返回协议编辑工作台';
                } else if (returnId === 'protocol-viewer-view') {
                    backLabel = '查阅';
                    backTitle = '返回只读查阅模式';
                }
                btnBack.innerHTML = `<i class="fa-solid fa-arrow-left"></i> ${backLabel}`;
                btnBack.title = backTitle;
                btnBack.onclick = () => {
                    if (typeof window.switchToView === 'function') {
                        window.switchToView(returnId);
                    }
                };
            }

            // 顶栏「查阅模式」按钮
            const btnGotoViewer = document.getElementById('btn-vm-goto-viewer');
            if (btnGotoViewer) {
                btnGotoViewer.onclick = () => {
                    if (this.currentProto) {
                        if (typeof window.openProtocolViewer === 'function') {
                            window.openProtocolViewer(this.currentProto);
                        } else if (typeof window.switchToView === 'function') {
                            window.switchToView('protocol-viewer-view');
                        }
                    }
                };
            }

            // 顶栏「进入工作台」按钮 (主要操作入口，支持修改与升版归档)
            const btnGotoWorkbench = document.getElementById('btn-vm-goto-workbench');
            if (btnGotoWorkbench) {
                btnGotoWorkbench.onclick = () => {
                    if (!this.currentProto) return;
                    if (this.currentProto.type === 'ARINC429') {
                        if (typeof window.openArincProtocol === 'function') {
                            window.openArincProtocol(this.currentProto);
                        } else if (typeof window.switchToView === 'function') {
                            window.switchToView('arinc429-view');
                        }
                    } else if (this.currentProto.type === 'CAN') {
                        if (typeof window.loadCanProtocolIntoEditor === 'function') {
                            window.loadCanProtocolIntoEditor(this.currentProto.id || this.currentProto);
                        } else if (typeof window.switchToView === 'function') {
                            window.switchToView('can-view');
                        }
                    } else {
                        if (typeof window.openSerialProtocol === 'function') {
                            window.openSerialProtocol(this.currentProto);
                        } else if (typeof window.switchToView === 'function') {
                            window.switchToView('serial-view');
                        }
                    }
                };
            }

            // 顶栏「版本历程」按钮：点击呼出时间轴弹窗
            const btnOpenTimeline = document.getElementById('btn-vm-open-timeline');
            const timelineModal = document.getElementById('protocol-timeline-modal');
            const btnCloseModal = document.getElementById('btn-close-timeline-modal');
            const btnCloseFooter = document.getElementById('btn-close-timeline-footer');

            if (btnOpenTimeline && timelineModal) {
                btnOpenTimeline.onclick = () => {
                    this.renderTimeline();
                    timelineModal.style.display = 'flex';
                };
            }
            if (btnCloseModal && timelineModal) {
                btnCloseModal.onclick = () => {
                    timelineModal.style.display = 'none';
                };
            }
            if (btnCloseFooter && timelineModal) {
                btnCloseFooter.onclick = () => {
                    timelineModal.style.display = 'none';
                };
            }

            // 未归档提示条按钮交互
            const btnUwbWorkbench = document.getElementById('btn-uwb-workbench');
            if (btnUwbWorkbench) {
                btnUwbWorkbench.onclick = () => {
                    if (!this.currentProto) return;
                    if (this.currentProto.type === 'ARINC429') {
                        if (typeof window.openArincProtocol === 'function') window.openArincProtocol(this.currentProto);
                        else if (typeof window.switchToView === 'function') window.switchToView('arinc429-view');
                    } else {
                        if (typeof window.openSerialProtocol === 'function') window.openSerialProtocol(this.currentProto);
                        else if (typeof window.switchToView === 'function') window.switchToView('serial-view');
                    }
                };
            }

            const btnUwbRevert = document.getElementById('btn-uwb-revert');
            if (btnUwbRevert) {
                btnUwbRevert.onclick = async () => {
                    if (this.currentProto) {
                        const ok = await ArchiveManager.revertToArchived(this.currentProto);
                        if (ok) {
                            this.loadProtocol(this.currentProto);
                        }
                    }
                };
            }
        },

        // 初始化左侧目录控制条 (全部 vs 仅变化 切换胶囊与搜索过滤)
        initCatalogControls() {
            const btnAll = document.getElementById('btn-diff-filter-all');
            const btnChanged = document.getElementById('btn-diff-filter-changed');
            const searchInput = document.getElementById('vm-diff-label-search');
            const clearBtn = document.getElementById('btn-clear-diff-search');

            if (btnAll) {
                btnAll.onclick = () => {
                    this.activeDiffFilterMode = 'all';
                    btnAll.classList.add('active');
                    if (btnChanged) btnChanged.classList.remove('active');
                    this.renderDiffCatalog();
                };
            }
            if (btnChanged) {
                btnChanged.onclick = () => {
                    this.activeDiffFilterMode = 'changed';
                    btnChanged.classList.add('active');
                    if (btnAll) btnAll.classList.remove('active');
                    this.renderDiffCatalog();
                };
            }

            if (searchInput) {
                searchInput.oninput = (e) => {
                    this.activeDiffSearch = (e.target.value || '').trim();
                    if (clearBtn) clearBtn.style.display = this.activeDiffSearch ? 'inline-flex' : 'none';
                    this.renderDiffCatalog();
                };
            }

            if (clearBtn) {
                clearBtn.onclick = () => {
                    if (searchInput) searchInput.value = '';
                    this.activeDiffSearch = '';
                    clearBtn.style.display = 'none';
                    this.renderDiffCatalog();
                };
            }
        },

        // 载入协议数据并渲染
        loadProtocol(proto, preferVersion = null) {
            if (!proto) return;
            this.currentProto = proto;

            // 顶栏协议名称、总线类型与产品型号
            const nameEl = document.getElementById('vm-current-proto-name');
            if (nameEl) {
                nameEl.textContent = proto.name || '通信协议';
                nameEl.title = proto.name || '通信协议';
            }

            const badgeEl = document.getElementById('vm-current-proto-badge');
            if (badgeEl) {
                badgeEl.textContent = proto.type === 'ARINC429' ? 'ARINC 429' : (proto.type === 'Serial' ? (proto.subType || '串口通信') : proto.type);
            }

            const prodEl = document.getElementById('vm-current-proto-product');
            if (prodEl) {
                if (proto.product) {
                    prodEl.style.display = 'inline-flex';
                    prodEl.innerHTML = `<i class="fa-solid fa-cube"></i> ${proto.product}`;
                    prodEl.title = `所属产品: ${proto.product}`;
                } else {
                    prodEl.style.display = 'none';
                }
            }

            // 构建版本发展历程节点
            this.historyNodes = this.buildHistoryNodes(proto);

            // 预设过滤状态与选中
            this.activeDiffFilterMode = 'all';
            this.activeDiffSearch = '';
            this.activeSelectedLabelKey = null;

            const btnAll = document.getElementById('btn-diff-filter-all');
            const btnChanged = document.getElementById('btn-diff-filter-changed');
            if (btnAll) btnAll.classList.add('active');
            if (btnChanged) btnChanged.classList.remove('active');

            // 初始化顶栏版本选择下拉框
            this.setupDiffVersionSelectors(preferVersion);

            // 计算并渲染双栏对比
            this.calculateAndRenderDiff();
        },

        // 初始化顶栏对比基准 (Base) 与对比目标 (Target) 下拉选择器
        setupDiffVersionSelectors(preferVersion = null) {
            const baseSel = document.getElementById('vm-diff-base-select');
            const targetSel = document.getElementById('vm-diff-target-select');
            if (!baseSel || !targetSel) return;

            baseSel.innerHTML = '';
            targetSel.innerHTML = '';

            if (!this.historyNodes || this.historyNodes.length === 0) {
                const opt = document.createElement('option');
                opt.value = 'idx_0';
                opt.textContent = '当前协议 (v1.0)';
                baseSel.appendChild(opt);
                targetSel.appendChild(opt.cloneNode(true));
                return;
            }

            // 填充两边的 options (索引 0 为最新版本/工作副本，越往后越早)
            this.historyNodes.forEach((node, idx) => {
                const verStr = node.rawVersion || node.version;
                let labelText = '';
                if (node.isWorkingCopy) {
                    labelText = `工作副本 (${verStr} 最新)`;
                } else if (node.isBaseline) {
                    labelText = node.isArchived ? `${verStr} (正式基准)` : `${verStr} (初始基准)`;
                } else {
                    labelText = `${verStr} (已归档)`;
                }

                const optBase = document.createElement('option');
                optBase.value = `idx_${idx}`;
                optBase.textContent = labelText;
                baseSel.appendChild(optBase);

                const optTarget = document.createElement('option');
                optTarget.value = `idx_${idx}`;
                optTarget.textContent = labelText;
                targetSel.appendChild(optTarget);
            });

            // 默认基准 (Base) 与目标 (Target) 匹配：
            // Target 默认为 idx_0 (最新工作副本或最新正式版本)
            // Base 默认为 idx_1 (上一版本)，若无其他版本则同为 idx_0
            let defaultTargetIdx = 0;
            let defaultBaseIdx = (this.historyNodes.length > 1) ? 1 : 0;

            if (preferVersion) {
                const foundIdx = this.historyNodes.findIndex(n => n.rawVersion === preferVersion || n.version.includes(preferVersion));
                if (foundIdx !== -1) {
                    defaultTargetIdx = foundIdx;
                    defaultBaseIdx = (foundIdx + 1 < this.historyNodes.length) ? (foundIdx + 1) : (foundIdx > 0 ? 0 : 0);
                }
            }

            baseSel.value = `idx_${defaultBaseIdx}`;
            targetSel.value = `idx_${defaultTargetIdx}`;

            baseSel.onchange = () => {
                this.calculateAndRenderDiff();
            };
            targetSel.onchange = () => {
                this.calculateAndRenderDiff();
            };
        },

        // 执行全局语义 Diff 计算并刷新界面
        calculateAndRenderDiff() {
            const baseSel = document.getElementById('vm-diff-base-select');
            const targetSel = document.getElementById('vm-diff-target-select');

            let baseIdx = 0;
            let targetIdx = 0;

            if (baseSel && baseSel.value && baseSel.value.startsWith('idx_')) {
                baseIdx = parseInt(baseSel.value.replace('idx_', ''), 10) || 0;
            }
            if (targetSel && targetSel.value && targetSel.value.startsWith('idx_')) {
                targetIdx = parseInt(targetSel.value.replace('idx_', ''), 10) || 0;
            }

            const baseNode = this.historyNodes[baseIdx] || this.historyNodes[0] || { data: this.currentProto };
            const targetNode = this.historyNodes[targetIdx] || this.historyNodes[0] || { data: this.currentProto };

            this.selectedBaseNode = baseNode;
            this.selectedTargetNode = targetNode;

            const baseData = baseNode.data || this.currentProto || {};
            const targetData = targetNode.data || this.currentProto || {};

            // 更新未归档横幅 (若目标是修改中工作副本)
            const unarchivedBanner = document.getElementById('vm-unarchived-banner');
            if (unarchivedBanner) {
                if (targetNode.isWorkingCopy) {
                    unarchivedBanner.style.display = 'flex';
                    const uwbBase = document.getElementById('uwb-base-ver');
                    if (uwbBase) uwbBase.textContent = baseNode.rawVersion || baseNode.version;
                } else {
                    unarchivedBanner.style.display = 'none';
                }
            }

            // 更新双栏列头
            const dchBaseName = document.getElementById('dch-base-name');
            const dchBaseMeta = document.getElementById('dch-base-meta');
            const dchTargetName = document.getElementById('dch-target-name');
            const dchTargetMeta = document.getElementById('dch-target-meta');

            if (dchBaseName) {
                dchBaseName.textContent = `[${baseNode.rawVersion || baseNode.version}] ${(baseData && baseData.name) || '基准协议'}`;
            }
            if (dchBaseMeta) {
                const baseLabel = baseNode.isWorkingCopy ? '工作副本' : (baseNode.isBaseline ? (baseNode.isArchived ? '正式生效基准' : '初始基准') : '历史归档');
                dchBaseMeta.textContent = `时间: ${this.formatTime(baseNode.timestamp)} · ${baseLabel}`;
            }

            if (dchTargetName) {
                dchTargetName.textContent = `[${targetNode.rawVersion || targetNode.version}] ${(targetData && targetData.name) || '目标协议'}`;
            }
            if (dchTargetMeta) {
                const targetLabel = targetNode.isWorkingCopy ? '当前未归档工作副本' : (targetNode.isBaseline ? (targetNode.isArchived ? '当前正式基准' : '当前初始基准') : '已归档版本');
                dchTargetMeta.textContent = `时间: ${this.formatTime(targetNode.timestamp)} · ${targetLabel}`;
            }

            // 核心判定：是否为同一版本自身对比或当前仅有单版本基准
            const isSingleVersionOrIdentical = (baseIdx === targetIdx) || (!this.historyNodes || this.historyNodes.length <= 1);
            let diffReport;
            if (isSingleVersionOrIdentical) {
                // 两侧选定同一版本或当前仅有单版本基准：深度构建 100% 纯净且完全无差异的报告对象，杜绝任何历史残留假阳性
                diffReport = DiffEngine.compareProtocols(baseData, baseData);
                diffReport.summary.totalModifiedLabels = 0;
                diffReport.summary.totalAddedLabels = 0;
                diffReport.summary.totalDeletedLabels = 0;
                diffReport.summary.totalSignalsInvolved = 0;
                diffReport.summary.totalSignalsAdded = 0;
                diffReport.summary.totalSignalsDeleted = 0;
                diffReport.summary.totalSignalsModified = 0;
                diffReport.summary.totalAttributeChanges = 0;
                diffReport.summary.breakingChangesCount = 0;
                diffReport.summary.nonBreakingChangesCount = 0;
                diffReport.summary.summarySentences = [];
                diffReport.details = [];
                diffReport.summarySentences = [];
                (diffReport.packets || []).forEach(pkt => {
                    pkt.status = 'same';
                    pkt.impact = 'none';
                    pkt.changes = [];
                    (pkt.frames || []).forEach(f => {
                        f.status = 'same';
                        f.impact = 'none';
                        f.wordChanges = [];
                        f.metrics = {
                            signalsInvolved: 0,
                            signalsAdded: 0,
                            signalsDeleted: 0,
                            signalsModified: 0,
                            signalsSame: f.signals ? f.signals.length : 0,
                            attributeChanges: 0,
                            breaking: 0,
                            nonBreaking: 0
                        };
                        (f.signals || []).forEach(s => {
                            s.status = 'same';
                            s.impact = 'none';
                            s.changedAttrCount = 0;
                            s.breakingCount = 0;
                            s.nonBreakingCount = 0;
                            s.changesList = [];
                        });
                    });
                });
            } else {
                diffReport = DiffEngine.compareProtocols(baseData, targetData);
            }
            this.currentDiffReport = diffReport;

            // 更新顶部三维指标芯片：修改了 X 个 Label · 涉及 Y 个信号 · 共 Z 项属性变更 · W 破坏性 · K 兼容
            const summary = diffReport.summary || {};
            const totalModifiedLabels = (summary.totalModifiedLabels || 0) + (summary.totalAddedLabels || 0) + (summary.totalDeletedLabels || 0);

            const elLabels = document.getElementById('vdt-metric-labels');
            const elSignals = document.getElementById('vdt-metric-signals');
            const elAttrs = document.getElementById('vdt-metric-attrs');
            const elBreaking = document.getElementById('vdt-metric-breaking');
            const elCompatible = document.getElementById('vdt-metric-compatible');

            if (elLabels) elLabels.innerHTML = `<i class="fa-solid fa-layer-group"></i> <b>${totalModifiedLabels}</b> 个 Label`;
            if (elSignals) elSignals.innerHTML = `<i class="fa-solid fa-cube"></i> <b>${summary.totalSignalsInvolved || 0}</b> 个信号`;
            if (elAttrs) elAttrs.innerHTML = `<i class="fa-solid fa-list-check"></i> <b>${summary.totalAttributeChanges || 0}</b> 项属性变更`;
            if (elBreaking) elBreaking.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> <b>${summary.breakingChangesCount || 0}</b> 破坏性`;
            if (elCompatible) elCompatible.innerHTML = `<i class="fa-solid fa-shield-halved"></i> <b>${summary.nonBreakingChangesCount || 0}</b> 兼容`;

            // 渲染左侧 Label 目录
            this.renderDiffCatalog();
        },

        // 渲染左侧 Label 目录导航与状态徽章
        renderDiffCatalog() {
            const listEl = document.getElementById('vm-diff-catalog-list');
            const badgeAll = document.getElementById('diff-filter-count-all');
            const badgeChanged = document.getElementById('diff-filter-count-changed');
            if (!listEl) return;

            listEl.innerHTML = '';

            if (!this.currentDiffReport || !this.currentDiffReport.packets) {
                listEl.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-secondary); font-size:12px;">暂无对比数据</div>';
                return;
            }

            // 扁平提取所有 frames (保留其所在的 packet 信息)
            const allFrames = [];
            this.currentDiffReport.packets.forEach(packet => {
                (packet.frames || []).forEach(frame => {
                    allFrames.push({
                        ...frame,
                        packetName: packet.name,
                        packetType: packet.type
                    });
                });
            });

            const totalCount = allFrames.length;
            const changedCount = allFrames.filter(f => f.status !== 'same').length;

            if (badgeAll) badgeAll.textContent = String(totalCount);
            if (badgeChanged) badgeChanged.textContent = String(changedCount);

            // 过滤模式
            let filtered = allFrames;
            if (this.activeDiffFilterMode === 'changed') {
                filtered = filtered.filter(f => f.status !== 'same');
            }
            if (this.activeDiffSearch) {
                const q = this.activeDiffSearch.toLowerCase();
                filtered = filtered.filter(f => {
                    const oct = (f.label || '').toLowerCase();
                    const nm = (f.name || '').toLowerCase();
                    return oct.includes(q) || nm.includes(q);
                });
            }

            if (filtered.length === 0) {
                listEl.innerHTML = `
                    <div style="text-align:center; padding:30px 10px; color:var(--text-secondary); font-size:12px;">
                        <i class="fa-solid fa-filter" style="font-size:24px; opacity:0.4; margin-bottom:8px;"></i>
                        <div>无符合条件的标号字</div>
                        <div style="font-size:11px; margin-top:4px; opacity:0.8;">${this.activeDiffFilterMode === 'changed' ? '两个版本完全一致，无任何变更' : '未搜到匹配标号字'}</div>
                    </div>
                `;
                this.renderDualDeckForLabel(null);
                return;
            }

            // 选中项判定
            let activeKey = this.activeSelectedLabelKey;
            if (!activeKey || !filtered.some(f => f.key === activeKey)) {
                // 优先选中第一个有变动的，若全无变动则选列表中第 0 个
                const firstChanged = filtered.find(f => f.status !== 'same');
                activeKey = firstChanged ? firstChanged.key : filtered[0].key;
                this.activeSelectedLabelKey = activeKey;
            }

            // 渲染各条目
            filtered.forEach(f => {
                const item = document.createElement('div');
                const isActive = (f.key === activeKey);
                item.className = `vm-diff-catalog-item ${isActive ? 'active' : ''}`;
                item.setAttribute('data-frame-key', f.key);

                // 状态徽章：无变更保持灰色，有变更红/绿
                let badgeHtml = '';
                if (f.status === 'same') {
                    badgeHtml = '<span class="vdci-badge tag-unchanged">无变更</span>';
                } else if (f.status === 'added') {
                    badgeHtml = '<span class="vdci-badge tag-added"><i class="fa-solid fa-plus"></i> 新增</span>';
                } else if (f.status === 'deleted') {
                    badgeHtml = '<span class="vdci-badge tag-deleted"><i class="fa-solid fa-minus"></i> 已删</span>';
                } else if (f.status === 'modified') {
                    const modSigCount = (f.signals || []).filter(s => s.status !== 'same').length;
                    if (f.impact === 'breaking') {
                        badgeHtml = `<span class="vdci-badge tag-breaking" title="包含位段偏移、数据类型改变或删除信号"><i class="fa-solid fa-triangle-exclamation"></i> 破坏性 ${modSigCount > 0 ? `(${modSigCount})` : ''}</span>`;
                    } else {
                        badgeHtml = `<span class="vdci-badge tag-compatible" title="兼容变更"><i class="fa-solid fa-shield-halved"></i> 兼容 ${modSigCount > 0 ? `(${modSigCount})` : ''}</span>`;
                    }
                }

                item.innerHTML = `
                    <div class="vdci-left">
                        <span class="vdci-octal">${escapeHTML(f.label || '000₈')}</span>
                        <span class="vdci-name" title="${escapeHTML(f.name || '未命名')}">${escapeHTML(f.name || '未命名')}</span>
                    </div>
                    ${badgeHtml}
                `;

                item.onclick = () => {
                    this.activeSelectedLabelKey = f.key;
                    listEl.querySelectorAll('.vm-diff-catalog-item').forEach(el => el.classList.remove('active'));
                    item.classList.add('active');
                    this.renderDualDeckForLabel(f.key);
                };

                listEl.appendChild(item);
            });

            // 渲染选中的双栏对照
            this.renderDualDeckForLabel(activeKey);
        },

        // 渲染右侧选定 Label 的左右双栏对照 (左列上一版 vs 右列当前版本)
        renderDualDeckForLabel(frameKey) {
            const deckBody = document.getElementById('vm-diff-deck-body');
            if (!deckBody) return;
            deckBody.innerHTML = '';

            if (!frameKey || !this.currentDiffReport) {
                deckBody.innerHTML = `
                    <div class="diff-empty-state">
                        <i class="fa-solid fa-code-compare" style="font-size:36px; opacity:0.35;"></i>
                        <div class="des-title">请从左侧选择标号字进行对比</div>
                        <div class="des-subtitle">选择任意标号字，在此查看上一版与当前版本的左右对照、32-Bit 位域图与字段定义。</div>
                    </div>
                `;
                return;
            }

            // 找到选中的 frameDiff
            let targetFrame = null;
            let targetPacket = null;
            for (const p of (this.currentDiffReport.packets || [])) {
                for (const f of (p.frames || [])) {
                    if (f.key === frameKey) {
                        targetFrame = f;
                        targetPacket = p;
                        break;
                    }
                }
                if (targetFrame) break;
            }

            if (!targetFrame) {
                deckBody.innerHTML = `
                    <div class="diff-empty-state">
                        <i class="fa-solid fa-circle-question" style="font-size:36px; opacity:0.35;"></i>
                        <div class="des-title">未找到选定的标号字</div>
                        <div class="des-subtitle">该标号字可能在筛选条件变更后不再可见。</div>
                    </div>
                `;
                return;
            }

            const isArinc = (this.currentProto && this.currentProto.type === 'ARINC429') || (targetPacket && targetPacket.type === 'ARINC429');
            const isCan = (this.currentProto && this.currentProto.type === 'CAN') || (targetPacket && targetPacket.type === 'CAN');
            const { status, impact, baseWord, targetWord, label, name, bitfield, signals, wordChanges } = targetFrame;

            // ----------------------------------------------------
            // 模块 1：标号字摘要头 (Word Header Row) - 左右双栏并排
            // ----------------------------------------------------
            const renderSingleWordCard = (word, role, cardStatus) => {
                if (!word || cardStatus === 'ghost') {
                    return `
                        <div class="diff-word-card ghost-card">
                            <span><i class="fa-solid fa-ban"></i> ${role === 'base' ? '上一版本中未定义此项' : '当前版本中已删除此项'}</span>
                        </div>
                    `;
                }

                const octal = isArinc
                    ? `${word.label || word.labelOctal || label || '000'}₈`
                    : (word.isCanId ? 'CAN ID' : (label || `Byte ${word.offset !== undefined ? word.offset : 0}`));
                const wordName = word.name || name || '未命名';
                const period = word.period || (targetPacket ? targetPacket.period : '-') || '-';
                const dir = word.direction || (targetPacket ? targetPacket.direction : 'tx') || 'tx';
                const sdi = (word.sdi !== undefined && word.sdi !== null) ? word.sdi : '-';
                const ssm = (word.ssm !== undefined && word.ssm !== null) ? word.ssm : '-';
                const parity = word.parity || '奇校验';

                // 判断卡片变更类名：无变更保持灰色
                let cardClass = 'unchanged';
                if (cardStatus === 'breaking') cardClass = 'breaking';
                else if (cardStatus === 'compatible') cardClass = 'compatible';

                const metaChipsHtml = isArinc ? `
                    <span class="dwc-prop-chip"><i class="fa-regular fa-clock"></i> 周期: <b>${escapeHTML(period)}</b></span>
                    <span class="dwc-prop-chip">SDI: <b>${escapeHTML(String(sdi))}</b></span>
                    <span class="dwc-prop-chip">SSM: <b>${escapeHTML(String(ssm))}</b></span>
                    <span class="dwc-prop-chip">校验: <b>${escapeHTML(parity)}</b></span>
                    <span class="dwc-prop-chip"><i class="fa-solid fa-cube"></i> 字段: <b>${(word.fields || word.signals || []).length} 个</b></span>
                ` : `
                    <span class="dwc-prop-chip"><i class="fa-regular fa-clock"></i> 周期: <b>${escapeHTML(period)}</b></span>
                    ${word.canId ? `<span class="dwc-prop-chip">AllBits: <b>${escapeHTML(word.canId)}</b></span>` : ''}
                    <span class="dwc-prop-chip"><i class="fa-solid fa-cube"></i> 位域/字段: <b>${(word.fields || word.signals || []).length} 个</b></span>
                `;

                return `
                    <div class="diff-word-card ${cardClass}">
                        <div class="dwc-top">
                            <div class="dwc-title-box">
                                <span class="dwc-octal">${escapeHTML(octal)}</span>
                                <span class="dwc-name">${escapeHTML(wordName)}</span>
                            </div>
                            <span class="dense-dir-tag ${dir === 'rx' ? 'dir-rx' : 'dir-tx'}" style="font-size:10px; padding:1px 6px;">${dir === 'rx' ? '接收' : '发送'}</span>
                        </div>
                        <div class="dwc-meta-row">
                            ${metaChipsHtml}
                        </div>
                    </div>
                `;
            };

            const baseCardStatus = (status === 'added') ? 'ghost' : (status === 'same' ? 'unchanged' : impact);
            const targetCardStatus = (status === 'deleted') ? 'ghost' : (status === 'same' ? 'unchanged' : impact);

            const headerRowHtml = `
                <div class="diff-dual-word-header-row">
                    ${renderSingleWordCard(baseWord, 'base', baseCardStatus)}
                    ${renderSingleWordCard(targetWord, 'target', targetCardStatus)}
                </div>
            `;

            // ----------------------------------------------------
            // 模块 2：32-Bit 位域对比区域 (Dual 32-Bit Section)
            // ----------------------------------------------------
            let bitfieldHtml = '';
            if (isArinc && bitfield && bitfield.beforeBits && bitfield.afterBits) {
                const render32Grid = (bits, isTarget) => {
                    return bits.map(b => {
                        let cellClass = 'bit-unchanged';
                        let tooltip = `B${b.bit}: ${b.signalName || b.role || '未分配'}`;

                        if (b.status === 'deleted') {
                            cellClass = 'bit-breaking';
                            tooltip = `[💥 释放/删除] B${b.bit}: ${b.signalName} (破坏性)`;
                        } else if (b.status === 'added') {
                            cellClass = 'bit-compatible';
                            tooltip = `[✅ 新增占用] B${b.bit}: ${b.signalName} (兼容)`;
                        } else if (b.status === 'modified') {
                            cellClass = (b.impact === 'breaking' || b.isBreaking) ? 'bit-breaking' : 'bit-compatible';
                            tooltip = `[⚡ 偏移/变更] B${b.bit}: ${b.signalName}`;
                        } else if (b.status === 'same') {
                            cellClass = 'bit-unchanged';
                            tooltip = `[无变更] B${b.bit}: ${b.signalName || '保持一致'}`;
                        }

                        return `<div class="diff-bit-cell ${cellClass}" title="${escapeHTML(tooltip)}"><span>${b.bit}</span></div>`;
                    }).join('');
                };

                bitfieldHtml = `
                    <div class="diff-dual-32bit-section">
                        <div class="diff-dual-32bit-head">
                            <span class="diff-dual-32bit-title"><i class="fa-solid fa-microchip" style="color:var(--accent-color);"></i> 32-Bit 传输位域对照 (B1~B32)</span>
                            <div class="diff-dual-32bit-legend">
                                <span class="diff-legend-item"><span class="legend-box" style="background:#f1f5f9; border:1px solid #cbd5e1;"></span>保持一致(灰色)</span>
                                <span class="diff-legend-item"><span class="legend-box" style="background:rgba(239,68,68,0.25); border:1px solid #ef4444;"></span>破坏性变更(红色)</span>
                                <span class="diff-legend-item"><span class="legend-box" style="background:rgba(16,185,129,0.25); border:1px solid #10b981;"></span>兼容变更(绿色)</span>
                            </div>
                        </div>
                        <div class="diff-dual-32bit-grid-row">
                            <div class="diff-single-32bit-panel">
                                <div class="diff-single-32bit-subhead">
                                    <span><i class="fa-solid fa-clock-rotate-left"></i> 上一版 32-Bit 拓扑 (Base)</span>
                                    <span>B32 ➔ B1</span>
                                </div>
                                <div class="diff-single-32bit-grid">
                                    ${render32Grid(bitfield.beforeBits, false)}
                                </div>
                            </div>
                            <div class="diff-single-32bit-panel">
                                <div class="diff-single-32bit-subhead">
                                    <span><i class="fa-solid fa-bullseye"></i> 当前版本 32-Bit 拓扑 (Target)</span>
                                    <span>B32 ➔ B1</span>
                                </div>
                                <div class="diff-single-32bit-grid">
                                    ${render32Grid(bitfield.afterBits, true)}
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }

            // ----------------------------------------------------
            // 模块 3：字段工程规格逐项对照 (Dual Signals Section)
            // ----------------------------------------------------
            const renderSignalCard = (sig, isGhost, ghostText, cardStatus, attrDiffs = {}, role = 'base', sigDiff = null) => {
                if (isGhost || !sig) {
                    return `
                        <div class="diff-signal-card sig-ghost">
                            <span><i class="fa-solid fa-ban"></i> ${escapeHTML(ghostText || '无此信号')}</span>
                        </div>
                    `;
                }

                const sName = sig.name || '未命名信号';
                const sType = sig.dataType || sig.type || 'BNR';
                const sUnit = (sig.unit !== undefined && sig.unit !== null && String(sig.unit).trim() !== '') ? String(sig.unit).trim() : '-';
                const sScale = (sig.resolution !== undefined && sig.resolution !== null && sig.resolution !== '') ? sig.resolution : (sig.scale !== undefined && sig.scale !== '' ? sig.scale : 1);
                const sOffset = (sig.offset !== undefined && sig.offset !== null && sig.offset !== '') ? sig.offset : 0;
                
                // 单 bit 字段直观标识为 Bit 9 / Bit 12；多 bit 字段标识为跨度 B_start~B_end
                const sStart = parseInt(sig.startBit !== undefined && sig.startBit !== null ? sig.startBit : (sig.bitStart !== undefined ? sig.bitStart : (sig.offset !== undefined ? sig.offset : 1)), 10);
                const startVal = isNaN(sStart) ? 1 : sStart;
                const sLen = parseInt(sig.bitLength !== undefined && sig.bitLength !== null ? sig.bitLength : (sig.bitCount !== undefined ? sig.bitCount : (sig.length || sig.byteLength || 1)), 10) || 1;
                const endVal = startVal + sLen - 1;
                const sRange = (isArinc || isCan)
                    ? (sLen === 1 ? `Bit ${startVal}` : `B${startVal}~B${endVal}`)
                    : (sLen === 1 ? `Byte ${startVal}` : `Byte ${startVal}~${endVal}`);
                const sRemark = sig.remark || '-';

                // 卡片样式：未变更保持平静浅灰色；变更时基准端(左)为平静中性深灰，目标端(右)为红/绿级别标记
                let cardClass = 'sig-unchanged';
                let tagBadge = '<span class="diff-impact-badge" style="background:rgba(148,163,184,0.15); color:#64748b; border:1px solid rgba(148,163,184,0.25);">未变更</span>';

                if (cardStatus === 'breaking') {
                    if (role === 'base') {
                        cardClass = 'sig-base-modified';
                        tagBadge = '<span class="diff-impact-badge" style="background:rgba(100,116,139,0.12); color:#475569; border:1px solid rgba(100,116,139,0.25);"><i class="fa-solid fa-clock-rotate-left"></i> 变更前基准</span>';
                    } else {
                        cardClass = 'sig-breaking';
                        tagBadge = '<span class="diff-impact-badge breaking"><i class="fa-solid fa-triangle-exclamation"></i> 破坏性变更</span>';
                    }
                } else if (cardStatus === 'compatible') {
                    if (role === 'base') {
                        cardClass = 'sig-base-modified';
                        tagBadge = '<span class="diff-impact-badge" style="background:rgba(100,116,139,0.12); color:#475569; border:1px solid rgba(100,116,139,0.25);"><i class="fa-solid fa-clock-rotate-left"></i> 变更前基准</span>';
                    } else {
                        cardClass = 'sig-compatible';
                        tagBadge = '<span class="diff-impact-badge non_breaking"><i class="fa-solid fa-shield-halved"></i> 兼容变更</span>';
                    }
                } else if (cardStatus === 'deleted') {
                    cardClass = 'sig-breaking';
                    tagBadge = '<span class="diff-impact-badge breaking"><i class="fa-solid fa-minus"></i> 已删除信号</span>';
                } else if (cardStatus === 'added') {
                    cardClass = 'sig-compatible';
                    tagBadge = '<span class="diff-impact-badge non_breaking"><i class="fa-solid fa-plus"></i> 新增信号</span>';
                }

                // 重点内容点亮判定 (Illuminate Changed Properties)
                const isBitChanged = Boolean(
                    (attrDiffs.bitRange && attrDiffs.bitRange.changed) ||
                    (attrDiffs.startBit && attrDiffs.startBit.changed) ||
                    (attrDiffs.bitLength && attrDiffs.bitLength.changed) ||
                    (attrDiffs.bits && attrDiffs.bits.changed)
                );
                const isTypeChanged = Boolean((attrDiffs.dataType && attrDiffs.dataType.changed) || (attrDiffs.type && attrDiffs.type.changed));
                const isUnitChanged = Boolean(attrDiffs.unit && attrDiffs.unit.changed);
                const isScaleChanged = Boolean((attrDiffs.scale && attrDiffs.scale.changed) || (attrDiffs.resolution && attrDiffs.resolution.changed));
                const isOffsetChanged = Boolean(attrDiffs.offset && attrDiffs.offset.changed);
                const isNameChanged = Boolean(attrDiffs.name && attrDiffs.name.changed);

                // 信号名称渲染 (若改名则高亮对比，未改名保持纯净主文字)
                let nameHtml = `<span class="dsc-name">${escapeHTML(sName)}</span>`;
                if (isNameChanged) {
                    if (role === 'target') {
                        nameHtml = `<span class="dsc-name" style="color:var(--text-primary); font-weight:700;">${escapeHTML(sName)}</span> <span class="lit-pill-tag" style="background:#f59e0b; color:#ffffff;">名称变更</span>`;
                    } else {
                        nameHtml = `<span class="dsc-name" style="color:var(--text-secondary); text-decoration:line-through; opacity:0.75;">${escapeHTML(sName)}</span> <span class="lit-pill-tag base-tag">原名称</span>`;
                    }
                }

                // 点亮位段药丸 (左侧点亮原位，右侧点亮新位)
                let rangePillHtml = '';
                if (isBitChanged) {
                    if (role === 'target') {
                        const litCls = (cardStatus === 'compatible') ? 'compatible' : 'breaking';
                        rangePillHtml = `<span class="dsc-range-pill lit-up ${litCls}" title="变更后新起始位段"><i class="fa-solid fa-bolt"></i> ${sRange} <span class="lit-pill-tag">偏移 ➔</span></span>`;
                    } else {
                        rangePillHtml = `<span class="dsc-range-pill lit-up base-highlight" title="变更前原起始位段"><i class="fa-solid fa-clock-rotate-left"></i> ${sRange} <span class="lit-pill-tag base-tag">原位</span></span>`;
                    }
                } else {
                    rangePillHtml = `<span class="dsc-range-pill">${sRange}</span>`;
                }

                // 点亮各属性药丸 (未变更保持冷静中性灰，有变更按破坏性/兼容性/基准重点点亮发光)
                const typePillHtml = isTypeChanged
                    ? (role === 'base'
                        ? `<span class="static-pill lit-up base-highlight"><i class="fa-solid fa-cube"></i> 类型: <b>${escapeHTML(sType)}</b> <span class="lit-pill-tag base-tag">原值</span></span>`
                        : `<span class="static-pill lit-up breaking"><i class="fa-solid fa-cube"></i> 类型: <b>${escapeHTML(sType)}</b> <span class="lit-pill-tag">新值</span></span>`)
                    : `<span class="static-pill">类型: <b>${escapeHTML(sType)}</b></span>`;

                const unitPillHtml = isUnitChanged
                    ? (role === 'base'
                        ? `<span class="static-pill lit-up base-highlight"><i class="fa-solid fa-tag"></i> 单位: <b>${escapeHTML(sUnit)}</b> <span class="lit-pill-tag base-tag">原值</span></span>`
                        : `<span class="static-pill lit-up compatible"><i class="fa-solid fa-tag"></i> 单位: <b>${escapeHTML(sUnit)}</b> <span class="lit-pill-tag">新值</span></span>`)
                    : `<span class="static-pill">单位: <b>${escapeHTML(sUnit)}</b></span>`;

                const scalePillHtml = isScaleChanged
                    ? (role === 'base'
                        ? `<span class="static-pill lit-up base-highlight"><i class="fa-solid fa-calculator"></i> 比例: <b>${escapeHTML(String(sScale))}</b> <span class="lit-pill-tag base-tag">原值</span></span>`
                        : `<span class="static-pill lit-up breaking"><i class="fa-solid fa-calculator"></i> 比例: <b>${escapeHTML(String(sScale))}</b> <span class="lit-pill-tag">新值</span></span>`)
                    : `<span class="static-pill">比例: <b>${escapeHTML(String(sScale))}</b></span>`;

                const offsetPillHtml = isOffsetChanged
                    ? (role === 'base'
                        ? `<span class="static-pill lit-up base-highlight"><i class="fa-solid fa-bullseye"></i> 偏置: <b>${escapeHTML(String(sOffset))}</b> <span class="lit-pill-tag base-tag">原值</span></span>`
                        : `<span class="static-pill lit-up breaking"><i class="fa-solid fa-bullseye"></i> 偏置: <b>${escapeHTML(String(sOffset))}</b> <span class="lit-pill-tag">新值</span></span>`)
                    : `<span class="static-pill">偏置: <b>${escapeHTML(String(sOffset))}</b></span>`;

                // 重点变更条 (Delta Strip inside Card)
                let deltaStripHtml = '';
                if (sigDiff && sigDiff.changesList && sigDiff.changesList.length > 0) {
                    if (role === 'target') {
                        const items = sigDiff.changesList.map(ch => {
                            const isBrk = ch.impact === 'breaking';
                            const icon = isBrk ? 'fa-triangle-exclamation' : 'fa-circle-check';
                            return `<span class="delta-strip-item ${isBrk ? 'item-breaking' : 'item-compatible'}"><i class="fa-solid ${icon}"></i> <b>${escapeHTML(ch.prop)}:</b> ${escapeHTML(ch.before)} ➔ <span class="delta-after-val">${escapeHTML(ch.after)}</span></span>`;
                        }).join('');
                        deltaStripHtml = `<div class="dsc-delta-strip target-strip">${items}</div>`;
                    } else {
                        const items = sigDiff.changesList.map(ch => {
                            return `<span class="delta-strip-item" style="color:#475569;"><i class="fa-solid fa-clock-rotate-left"></i> <b>${escapeHTML(ch.prop)}:</b> <span class="delta-before-val">${escapeHTML(ch.before)}</span></span>`;
                        }).join('');
                        deltaStripHtml = `<div class="dsc-delta-strip base-strip">${items}</div>`;
                    }
                } else if (cardStatus === 'added' && role === 'target') {
                    deltaStripHtml = '<div class="dsc-delta-strip added-strip"><i class="fa-solid fa-plus-circle"></i> <b>新增信号:</b> 首次在当前版本中定义此物理量/状态</div>';
                } else if (cardStatus === 'deleted' && role === 'base') {
                    deltaStripHtml = '<div class="dsc-delta-strip deleted-strip"><i class="fa-solid fa-minus-circle"></i> <b>已删除信号:</b> 在当前版本中此信号已被移除释放</div>';
                }

                return `
                    <div class="diff-signal-card ${cardClass}">
                        <div class="dflc-sc-header">
                            <div class="dflc-sc-title">
                                ${nameHtml}
                                ${rangePillHtml}
                            </div>
                            ${tagBadge}
                        </div>
                        ${deltaStripHtml}
                        <div class="dflc-static-row" style="margin-top:2px;">
                            ${typePillHtml}
                            ${unitPillHtml}
                            ${scalePillHtml}
                            ${offsetPillHtml}
                            ${sRemark !== '-' ? `<span class="static-pill">说明: <b>${escapeHTML(sRemark)}</b></span>` : ''}
                        </div>
                    </div>
                `;
            };

            let signalsRowsHtml = '';
            const sigDiffList = signals || [];

            if (sigDiffList.length === 0) {
                signalsRowsHtml = '<div style="text-align:center; padding:18px; color:var(--text-secondary); font-size:12px;">该标号字未定义任何信号</div>';
            } else {
                signalsRowsHtml = sigDiffList.map(sd => {
                    const sBase = sd.baseSignal;
                    const sTarget = sd.targetSignal;
                    const attrDiffs = sd.attributes || {};

                    let leftHtml = '';
                    let rightHtml = '';

                    if (sd.status === 'same') {
                        // 两版完全一致：左右均保持平静灰色
                        leftHtml = renderSignalCard(sBase, false, '', 'unchanged', attrDiffs, 'base', sd);
                        rightHtml = renderSignalCard(sTarget, false, '', 'unchanged', attrDiffs, 'target', sd);
                    } else if (sd.status === 'deleted') {
                        // 左版有，右版已删除
                        leftHtml = renderSignalCard(sBase, false, '', 'deleted', attrDiffs, 'base', sd);
                        rightHtml = renderSignalCard(null, true, '当前版本中已删除此信号', 'deleted', attrDiffs, 'target', sd);
                    } else if (sd.status === 'added') {
                        // 左版无，右版新增
                        leftHtml = renderSignalCard(null, true, '上一版本中未定义此信号', 'added', attrDiffs, 'base', sd);
                        rightHtml = renderSignalCard(sTarget, false, '', 'added', attrDiffs, 'target', sd);
                    } else {
                        // 发生变更 (破坏性 vs 兼容)
                        const cardStatus = (sd.impact === 'breaking') ? 'breaking' : 'compatible';
                        leftHtml = renderSignalCard(sBase, false, '', cardStatus, attrDiffs, 'base', sd);
                        rightHtml = renderSignalCard(sTarget, false, '', cardStatus, attrDiffs, 'target', sd);
                    }

                    return `
                        <div class="diff-signal-pair-row">
                            ${leftHtml}
                            ${rightHtml}
                        </div>
                    `;
                }).join('');
            }

            const signalsSectionHtml = `
                <div class="diff-dual-signals-section">
                    <div class="diff-signals-head">
                        <span><i class="fa-solid fa-table-list" style="color:var(--accent-color);"></i> 字段工程规格定义对照 (${sigDiffList.length} 处字段)</span>
                        <span style="font-size:11px; font-weight:normal; color:var(--text-secondary);">成对逐行对照 · 无变更项保持灰色 · 变更项根据级别着色</span>
                    </div>
                    <div style="display:flex; flex-direction:column; gap:10px;">
                        ${signalsRowsHtml}
                    </div>
                </div>
            `;

            // 组装到主区域
            deckBody.innerHTML = `
                ${headerRowHtml}
                ${bitfieldHtml}
                ${signalsSectionHtml}
            `;
        },

        // 渲染 Git 风格时间轴 (Timeline) - 在弹窗中展示
        renderTimeline() {
            const container = document.getElementById('vm-timeline-container');
            const countBadge = document.getElementById('vm-history-count');
            if (!container) return;

            container.innerHTML = '';
            if (countBadge) {
                countBadge.textContent = `共 ${this.historyNodes.length} 个版本`;
            }

            if (!this.historyNodes || this.historyNodes.length === 0) {
                container.innerHTML = '<div style="text-align:center; padding:2rem 1rem; color:var(--text-secondary); font-size:12px;">暂无版本历程</div>';
                return;
            }

            this.historyNodes.forEach((node, idx) => {
                const item = document.createElement('div');
                item.className = `vm-commit-node ${node.isWorkingCopy ? 'is-working-copy' : ''} ${node.isBaseline ? 'is-current-baseline' : ''}`;

                let pointIcon = '<i class="fa-solid fa-code-commit"></i>';
                if (node.isWorkingCopy) pointIcon = '<i class="fa-solid fa-pen-nib"></i>';
                else if (node.isBaseline) pointIcon = '<i class="fa-solid fa-check"></i>';
                else if (node.isArchived) pointIcon = '<i class="fa-solid fa-box-archive"></i>';

                let tagHtml = '';
                if (node.isWorkingCopy) {
                    tagHtml = '<span class="vm-tag-status vm-tag-working">工作副本</span>';
                } else if (node.isBaseline) {
                    tagHtml = '<span class="vm-tag-status vm-tag-baseline">正式生效</span>';
                } else {
                    tagHtml = '<span class="vm-tag-status vm-tag-archived">已归档</span>';
                }

                let diffStat = '初始基线';
                if (node.diffCount > 0) {
                    diffStat = `${node.modifiedLabels || 0} 帧 · ${node.involvedSignals || 0} 信号 (${node.attrChanges || 0} 项变更)`;
                }

                item.innerHTML = `
                    <div class="vm-node-point" title="${node.isWorkingCopy ? '当前编辑中工作副本' : '历史归档版本'}">
                        ${pointIcon}
                    </div>
                    <div class="vm-node-card">
                        <div class="vm-nc-top">
                            <div class="vm-nc-ver-badge">
                                <span class="proto-version-pill ${node.isWorkingCopy ? 'is-modified' : ''}">${escapeHTML(node.rawVersion || node.version)}</span>
                                ${tagHtml}
                            </div>
                            <span class="vm-nc-time">${this.formatTime(node.timestamp)}</span>
                        </div>
                        <div class="vm-nc-msg" title="${escapeHTML(node.comment)}">
                            ${escapeHTML(node.comment)}
                        </div>
                        <div class="vm-nc-meta">
                            <span class="vm-nc-author"><i class="fa-regular fa-user"></i> ${escapeHTML(node.author || '工程师')}</span>
                            <span class="vm-nc-diff-stat">${diffStat}</span>
                        </div>
                        <div style="display:flex; gap:6px; margin-top:6px; justify-content:flex-end;">
                            <button type="button" class="btn btn-xs btn-secondary btn-select-as-base" title="将此版本设置为对比基准"><i class="fa-solid fa-arrows-left-right"></i> 作为基准对比</button>
                            ${!node.isWorkingCopy ? `<button type="button" class="btn btn-xs btn-danger-outline btn-revert-node" title="将协议回滚到此历史版本"><i class="fa-solid fa-rotate-left"></i> 回滚到此版</button>` : ''}
                        </div>
                    </div>
                `;

                // 绑定“作为基准对比”
                const btnBase = item.querySelector('.btn-select-as-base');
                if (btnBase) {
                    btnBase.onclick = (e) => {
                        e.stopPropagation();
                        const baseSel = document.getElementById('vm-diff-base-select');
                        if (baseSel) {
                            baseSel.value = `idx_${idx}`;
                            this.calculateAndRenderDiff();
                        }
                        const modal = document.getElementById('protocol-timeline-modal');
                        if (modal) modal.style.display = 'none';
                        showToast(`已选择 [${node.rawVersion || node.version}] 作为对比基准`, 'info');
                    };
                }

                // 绑定“回滚到此版”
                const btnRevert = item.querySelector('.btn-revert-node');
                if (btnRevert) {
                    btnRevert.onclick = (e) => {
                        e.stopPropagation();
                        this.revertToNode(node);
                    };
                }

                container.appendChild(item);
            });
        },

        // 回滚到指定的版本节点
        async revertToNode(node) {
            if (!node || !node.data) {
                alert('无法还原：该历史快照数据丢失或损坏。');
                return;
            }

            const verStr = node.rawVersion || node.version;
            const confirmed = confirm(`【高危操作提示】\n确定要将协议一键还原回历史归档版本 [${verStr}] 吗？\n当前编辑工作区的改动将被覆盖并重置。`);
            if (!confirmed) return;

            const proto = this.currentProto;
            const restored = JSON.parse(JSON.stringify(node.data));

            const id = proto.id;
            const archivedVersions = proto.archivedVersions;
            const cloudKey = proto._cloudKey;

            Object.assign(proto, restored);
            proto.id = id;
            proto.archivedVersions = archivedVersions;
            if (cloudKey) proto._cloudKey = cloudKey;
            proto.version = verStr;
            proto.lastArchivedVersion = verStr;
            proto.isArchived = true;
            proto.hasUnarchivedChanges = false;
            proto.lifecycleStatus = 'released';
            proto._cloudUpdated = Date.now();

            if (ProtoView.DraftManager && typeof ProtoView.DraftManager.clearDraft === 'function') {
                ProtoView.DraftManager.clearDraft(proto);
            }

            await ArchiveManager.persistProtocol(proto);
            showToast(`已成功还原到历史版本 [${verStr}]！`, 'success');

            const modal = document.getElementById('protocol-timeline-modal');
            if (modal) modal.style.display = 'none';

            ArchiveManager.refreshActiveViews(proto);
            this.loadProtocol(proto, verStr);
        },

        // 初始化左右分栏手柄拖动 (调宽目录)
        initResizer() {
            const resizer = document.getElementById('vm-diff-catalog-resizer');
            const panel = document.getElementById('vm-diff-catalog-panel');
            if (!resizer || !panel || resizer._initialized) return;
            resizer._initialized = true;

            let isDragging = false;
            let startX = 0;
            let startWidth = 0;

            resizer.addEventListener('mousedown', (e) => {
                isDragging = true;
                startX = e.clientX;
                startWidth = panel.getBoundingClientRect().width;
                document.body.style.cursor = 'col-resize';
                document.body.style.userSelect = 'none';
                resizer.classList.add('resizing');
                e.preventDefault();
            });

            document.addEventListener('mousemove', (e) => {
                if (!isDragging) return;
                const newWidth = Math.max(220, Math.min(480, startWidth + (e.clientX - startX)));
                panel.style.width = `${newWidth}px`;
            });

            document.addEventListener('mouseup', () => {
                if (isDragging) {
                    isDragging = false;
                    document.body.style.cursor = '';
                    document.body.style.userSelect = '';
                    resizer.classList.remove('resizing');
                }
            });
        }
    };

    // ========================================================
    // 全局挂载与公开方法暴露
    // ========================================================
    ProtoView.VersionManager = VersionManager;
    if (ProtoView.VersionManager && ArchiveManager) {
        ProtoView.VersionManager.ensureProtocolVersion = ArchiveManager.ensureProtocolVersion.bind(ArchiveManager);
    }

    global.openProtocolVersionView = function(protoIdOrProto, targetVersion = null) {
        VersionManager.openView(protoIdOrProto, targetVersion);
    };
    global.openProtocolVersionModal = function(protoIdOrProto, targetVersion = null) {
        VersionManager.openView(protoIdOrProto, targetVersion);
    };
    global.openProtocolDiffModal = function(targetProtoA = null, targetProtoB = null) {
        VersionManager.openView(targetProtoA, targetProtoB);
    };
    global.compareProtocolWithArchived = function(proto) {
        VersionManager.openModal(proto);
    };

})(window);
