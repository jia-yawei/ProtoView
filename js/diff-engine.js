/**
 * @file diff-engine.js
 * @brief ProtoView 通信协议四层嵌套 Diff 差异对比引擎
 * 四层模型: 协议汇总 (summary) → 帧/CAN ID/字节级 (frames) → 信号级 (signals) → 属性级 (attributes)
 */
(function(global) {
    'use strict';

    const ProtoView = global.ProtoView || {};
    global.ProtoView = ProtoView;

    const DiffEngine = {
        /**
         * 对比两个协议对象并输出四层嵌套差异报告
         * @param {Object} protoA 基准协议 (Before)
         * @param {Object} protoB 对比协议 (After)
         */
        compareProtocols(protoA, protoB) {
            const pA = protoA || {};
            const pB = protoB || {};
            const isArinc = (pA.type === 'ARINC429') || (pB.type === 'ARINC429');

            const report = {
                summary: {
                    totalModifiedLabels: 0,
                    totalAddedLabels: 0,
                    totalDeletedLabels: 0,
                    totalUnchangedLabels: 0,
                    totalSignalsInvolved: 0,
                    totalSignalsAdded: 0,
                    totalSignalsDeleted: 0,
                    totalSignalsModified: 0,
                    totalSignalsSame: 0,
                    totalAttributeChanges: 0,
                    breakingChangesCount: 0,
                    nonBreakingChangesCount: 0,
                    summarySentences: []
                },
                packets: [],
                frames: [],
                details: [],
                summarySentences: []
            };

            // 1. 协议级基础元信息对比
            this._compareBasicMeta(pA, pB, report);

            // 2. 数据包与帧/Label/字节层级多级对比
            const isCan = (pA.type === 'CAN') || (pB.type === 'CAN');
            this._comparePacketsNested(pA, pB, isArinc, report, isCan);

            report.summarySentences = report.summary.summarySentences;
            return report;
        },

        _compareBasicMeta(pA, pB, report) {
            if (pA.name && pB.name && pA.name !== pB.name) {
                const s = `协议名称由 “${pA.name}” 改为 “${pB.name}”`;
                report.summary.summarySentences.push(s);
                report.summary.totalAttributeChanges++;
                report.summary.nonBreakingChangesCount++;
                report.details.push({ target: '基本信息', prop: '协议名称', valA: pA.name, valB: pB.name, type: 'modified', impact: 'non_breaking' });
            }
            if (pA.version && pB.version && pA.version !== pB.version) {
                const s = `协议版本号由 ${pA.version} 变更为 ${pB.version}`;
                report.summary.summarySentences.push(s);
                report.summary.totalAttributeChanges++;
                report.summary.nonBreakingChangesCount++;
                report.details.push({ target: '基本信息', prop: '版本号', valA: pA.version, valB: pB.version, type: 'modified', impact: 'non_breaking' });
            }
            if (pA.speed && pB.speed && pA.speed !== pB.speed) {
                const s = `总线通信速率由 ${pA.speed} 改为 ${pB.speed}`;
                report.summary.summarySentences.push(s);
                report.summary.totalAttributeChanges++;
                report.summary.breakingChangesCount++;
                report.details.push({ target: '电气规范', prop: '通信速率', valA: pA.speed, valB: pB.speed, type: 'modified', impact: 'breaking' });
            }
            if (pA.baudRate && pB.baudRate && pA.baudRate !== pB.baudRate) {
                const s = `串口波特率由 ${pA.baudRate} bps 改为 ${pB.baudRate} bps`;
                report.summary.summarySentences.push(s);
                report.summary.totalAttributeChanges++;
                report.summary.breakingChangesCount++;
                report.details.push({ target: '电气规范', prop: '通信波特率', valA: `${pA.baudRate} bps`, valB: `${pB.baudRate} bps`, type: 'modified', impact: 'breaking' });
            }
            if (pA.parity && pB.parity && pA.parity !== pB.parity) {
                const s = `奇偶校验由 ${pA.parity} 改为 ${pB.parity}`;
                report.summary.summarySentences.push(s);
                report.summary.totalAttributeChanges++;
                report.summary.breakingChangesCount++;
                report.details.push({ target: '校验规范', prop: '奇偶校验', valA: pA.parity, valB: pB.parity, type: 'modified', impact: 'breaking' });
            }
        },

        _getPackets(p) {
            if (!p) return [];
            const isArinc = (p.type === 'ARINC429');
            let pkts = [];
            if (Array.isArray(p.packets) && p.packets.length > 0) {
                pkts = p.packets.map((pkt) => {
                    const clonePkt = Object.assign({}, pkt);
                    if (isArinc) {
                        if (!Array.isArray(clonePkt.words) || clonePkt.words.length === 0) {
                            clonePkt.words = (p.packets.length === 1 && Array.isArray(p.words) && p.words.length > 0) ? p.words : (clonePkt.words || []);
                        }
                    } else {
                        if (!Array.isArray(clonePkt.fields) || clonePkt.fields.length === 0) {
                            clonePkt.fields = (p.packets.length === 1 && Array.isArray(p.fields) && p.fields.length > 0) ? p.fields : (clonePkt.fields || []);
                        }
                    }
                    return clonePkt;
                });
            } else {
                pkts = [{
                    name: p.name || '默认数据包',
                    direction: p.direction || 'Tx',
                    period: p.period || 20,
                    words: p.words || [],
                    fields: p.fields || [],
                    frames: p.frames || []
                }];
            }
            return pkts;
        },

        _calculateByteLength(pkt) {
            if (!pkt) return 0;
            if (pkt.fields && Array.isArray(pkt.fields) && pkt.fields.length > 0) {
                let maxByte = 0;
                pkt.fields.forEach((f, idx) => {
                    const offset = f.offset !== undefined ? Number(f.offset) : idx;
                    const len = Number(f.byteLength || f.length || 1);
                    if ((offset + len) > maxByte) maxByte = offset + len;
                });
                return maxByte || pkt.fields.length;
            }
            if (pkt.words && Array.isArray(pkt.words) && pkt.words.length > 0) return pkt.words.length * 4;
            if (pkt.frames && Array.isArray(pkt.frames) && pkt.frames.length > 0) return pkt.frames.length * 8;
            return 0;
        },

        // 为 CAN 数据包构建统一的对比帧列表：CAN ID 结构体 + Byte 0~7 数据域
        _buildCanCompareItems(pkt) {
            if (!pkt) return [];
            const items = [];
            const canIdHex = pkt.canId || '0x18F00100';
            const idObj = (typeof CanHelper !== 'undefined' && CanHelper.decodeCanIdObj)
                ? CanHelper.decodeCanIdObj(canIdHex)
                : {};
            const idFields = pkt.idFields || idObj || {};
            const fieldDefs = (typeof CanHelper !== 'undefined' && CanHelper.CAN_ID_FIELDS) ? CanHelper.CAN_ID_FIELDS : [
                { key: 'selfDefine', name: '自定义', ident: 'SelfDefine', startBit: 0, bitLength: 8, isHex: true },
                { key: 'rci', name: 'RCI', ident: 'Rci', startBit: 8, bitLength: 2, isHex: false },
                { key: 'sourceId', name: '源ID', ident: 'SourceId', startBit: 10, bitLength: 6, isHex: false },
                { key: 'cmdType', name: '指令类型', ident: 'CmdType', startBit: 16, bitLength: 8, isHex: true },
                { key: 'msgType', name: '消息类型', ident: 'MsgType', startBit: 24, bitLength: 2, isHex: false },
                { key: 'lcc', name: 'LCC', ident: 'Lcc', startBit: 26, bitLength: 3, isHex: false },
                { key: 'rsvd', name: '保留', ident: 'Rsvd', startBit: 29, bitLength: 3, isHex: false }
            ];

            const idSignals = fieldDefs.map(meta => {
                const rawVal = idFields[meta.key] !== undefined ? idFields[meta.key] : (idObj[meta.key] || 0);
                const valStr = meta.isHex ? ('0x' + Number(rawVal || 0).toString(16).toUpperCase().padStart(2, '0')) : String(rawVal || 0);
                const fDict = (idFields.dicts && idFields.dicts[meta.key]) || {};
                const comment = (idFields.comments && idFields.comments[meta.key]) || '';
                const dictStr = Object.entries(fDict).map(([k, v]) => `${k}:${v}`).join('; ');
                return {
                    id: `can_id_${meta.key}`,
                    key: meta.key,
                    name: `${meta.name} (${meta.ident})`,
                    startBit: meta.startBit,
                    bitLength: meta.bitLength,
                    dataType: `u${meta.bitLength}`,
                    resolution: valStr,
                    offset: 0,
                    unit: '',
                    dict: fDict,
                    remark: [`值:${valStr}`, dictStr ? `字典:[${dictStr}]` : '', comment].filter(Boolean).join(' | ')
                };
            });

            items.push({
                isCanId: true,
                key: 'can_id',
                label: 'CAN ID',
                name: `帧 ID 结构体 (${canIdHex})`,
                canId: canIdHex,
                signals: idSignals
            });

            const bytes = Array.isArray(pkt.bytes) ? pkt.bytes : [];
            bytes.forEach((b, idx) => {
                const off = b.byteOffset !== undefined ? b.byteOffset : idx;
                items.push({
                    offset: off,
                    key: `byte_${off}`,
                    name: b.name || `Byte ${off}`,
                    signals: (b.signals || []).map(s => ({
                        ...s,
                        resolution: s.factor !== undefined ? s.factor : (s.resolution !== undefined ? s.resolution : 1),
                        remark: s.description !== undefined ? s.description : (s.remark || '')
                    }))
                });
            });

            return items;
        },

        _comparePacketsNested(pA, pB, isArinc, report, isCan = false) {
            const pktsA = this._getPackets(pA);
            const pktsB = this._getPackets(pB);
            const maxLen = Math.max(pktsA.length, pktsB.length);

            for (let i = 0; i < maxLen; i++) {
                const pktA = pktsA[i] || null;
                const pktB = pktsB[i] || null;
                const pktName = (pktB && pktB.name) || (pktA && pktA.name) || `数据包 ${i + 1}`;

                const packetDiff = {
                    name: pktName,
                    status: (!pktA && pktB) ? 'added' : ((pktA && !pktB) ? 'deleted' : 'same'),
                    impact: (!pktA && pktB) ? 'non_breaking' : ((pktA && !pktB) ? 'breaking' : 'none'),
                    changes: [],
                    frames: []
                };

                if (!pktA && pktB) {
                    const s = `新增数据包“${pktName}”`;
                    report.summary.summarySentences.push(s);
                    report.summary.nonBreakingChangesCount++;
                    report.summary.totalAttributeChanges++;
                    report.details.push({ target: pktName, prop: '数据包定义', valA: '不存在', valB: '新增数据包', type: 'added', impact: 'non_breaking' });
                } else if (pktA && !pktB) {
                    const s = `删除数据包“${pktName}”`;
                    report.summary.summarySentences.push(s);
                    report.summary.breakingChangesCount++;
                    report.summary.totalAttributeChanges++;
                    report.details.push({ target: pktName, prop: '数据包定义', valA: '存在数据包', valB: '已删除', type: 'removed', impact: 'breaking' });
                } else {
                    const dirA = (pktA.direction === 'Rx') ? 'Rx' : 'Tx';
                    const dirB = (pktB.direction === 'Rx') ? 'Rx' : 'Tx';
                    if (dirA !== dirB) {
                        const s = `“${pktName}”通信方向由【${dirA === 'Rx' ? '接收' : '发送'}】改为【${dirB === 'Rx' ? '接收' : '发送'}】`;
                        report.summary.summarySentences.push(s);
                        report.summary.breakingChangesCount++;
                        report.summary.totalAttributeChanges++;
                        packetDiff.changes.push({ prop: '通信方向', valA: dirA, valB: dirB, impact: 'breaking' });
                        report.details.push({ target: pktName, prop: '通信方向', valA: dirA, valB: dirB, type: 'modified', impact: 'breaking' });
                    }

                    const perA = Number(pktA.period !== undefined && pktA.period !== null && pktA.period !== '' ? pktA.period : 20) || 20;
                    const perB = Number(pktB.period !== undefined && pktB.period !== null && pktB.period !== '' ? pktB.period : 20) || 20;
                    if (perA !== perB) {
                        const s = `“${pktName}”通信周期由 ${perA}ms 改为 ${perB}ms`;
                        report.summary.summarySentences.push(s);
                        report.summary.nonBreakingChangesCount++;
                        report.summary.totalAttributeChanges++;
                        packetDiff.changes.push({ prop: '通信周期', valA: `${perA}ms`, valB: `${perB}ms`, impact: 'non_breaking' });
                        report.details.push({ target: pktName, prop: '通讯周期', valA: `${perA}ms`, valB: `${perB}ms`, type: 'modified', impact: 'non_breaking' });
                    }
                }

                const itemsA = pktA ? (isCan ? this._buildCanCompareItems(pktA) : (isArinc ? (pktA.words || []) : (pktA.fields || []))) : [];
                const itemsB = pktB ? (isCan ? this._buildCanCompareItems(pktB) : (isArinc ? (pktB.words || []) : (pktB.fields || []))) : [];

                const frameDiffs = this._compareFrames(itemsA, itemsB, isArinc, pktName, report);
                packetDiff.type = isCan ? 'CAN' : (isArinc ? 'ARINC429' : 'Serial');
                packetDiff.frames = frameDiffs;
                report.packets.push(packetDiff);
                report.frames.push(...frameDiffs);
            }
        },

        _compareFrames(itemsA, itemsB, isArinc, pktName, report) {
            const frameDiffs = [];
            const getFrameKey = (it, idx) => {
                if (!it) return `idx_${idx}`;
                if (it.isCanId) return 'can_id';
                if (isArinc) {
                    const lbl = (it.label !== undefined && it.label !== null ? String(it.label).trim() : String(idx)).padStart(3, '0');
                    let sdiStr = '';
                    if (it.sdi !== undefined && it.sdi !== null && String(it.sdi).trim() !== '') {
                        const parsedSdi = parseInt(it.sdi, 10);
                        sdiStr = isNaN(parsedSdi) ? String(it.sdi).trim() : String(parsedSdi);
                    }
                    return sdiStr !== '' ? `${lbl}_sdi${sdiStr}` : lbl;
                }
                const offsetVal = (it.offset !== undefined && it.offset !== null && it.offset !== '') ? it.offset : (it.startByte !== undefined ? it.startByte : null);
                return offsetVal !== null ? `byte_${offsetVal}` : (it.key || `field_${idx}`);
            };

            const mapA = new Map();
            itemsA.forEach((it, idx) => mapA.set(getFrameKey(it, idx), it));

            const mapB = new Map();
            itemsB.forEach((it, idx) => mapB.set(getFrameKey(it, idx), it));

            const allKeys = [];
            itemsA.forEach((it, idx) => {
                const k = getFrameKey(it, idx);
                if (!allKeys.includes(k)) allKeys.push(k);
            });
            itemsB.forEach((it, idx) => {
                const k = getFrameKey(it, idx);
                if (!allKeys.includes(k)) allKeys.push(k);
            });

            allKeys.forEach(k => {
                const fA = mapA.get(k) || null;
                const fB = mapB.get(k) || null;
                const refItem = fB || fA;
                const frameLabel = refItem.isCanId
                    ? 'CAN ID'
                    : (isArinc
                        ? `${(refItem.label || '000').toString().padStart(3, '0')}₈`
                        : `Byte ${refItem.offset !== undefined ? refItem.offset : (refItem.key || '0')}`);
                const frameName = (fB && fB.name) || (fA && fA.name) || '未命名';

                const fDiff = {
                    key: k,
                    label: frameLabel,
                    name: frameName,
                    status: 'same',
                    impact: 'none',
                    isArinc,
                    baseWord: fA,
                    targetWord: fB,
                    wordChanges: [],
                    signals: [],
                    metrics: {
                        signalsInvolved: 0,
                        signalsAdded: 0,
                        signalsDeleted: 0,
                        signalsModified: 0,
                        signalsSame: 0,
                        attributeChanges: 0,
                        breaking: 0,
                        nonBreaking: 0
                    },
                    bitfield: null
                };

                if (!fA && fB) {
                    fDiff.status = 'added';
                    fDiff.impact = 'non_breaking';
                    report.summary.totalAddedLabels++;
                    const s = `新增${isArinc ? '标号字' : '字节'} ${frameLabel} “${frameName}”`;
                    report.summary.summarySentences.push(s);
                    report.summary.totalAttributeChanges++;
                    report.summary.nonBreakingChangesCount++;
                    report.details.push({ target: `${frameLabel} (${frameName})`, prop: '标号字定义', valA: '未定义', valB: '新增标号字', type: 'added', impact: 'non_breaking' });

                    const sigsB = isArinc ? (fB.signals || []) : (fB.subFields || fB.signals || []);
                    sigsB.forEach(sB => {
                        const sDiff = this._createSingleSignalDiff(null, sB, 'added', isArinc);
                        fDiff.signals.push(sDiff);
                        fDiff.metrics.signalsAdded++;
                        fDiff.metrics.signalsInvolved++;
                        fDiff.metrics.attributeChanges += sDiff.changedAttrCount;
                        fDiff.metrics.nonBreaking += sDiff.nonBreakingCount;
                        report.summary.totalSignalsAdded++;
                        report.summary.totalSignalsInvolved++;
                        report.summary.totalAttributeChanges += sDiff.changedAttrCount;
                        report.summary.nonBreakingChangesCount += sDiff.nonBreakingCount;
                    });
                } else if (fA && !fB) {
                    fDiff.status = 'deleted';
                    fDiff.impact = 'breaking';
                    report.summary.totalDeletedLabels++;
                    const s = `删除${isArinc ? '标号字' : '字节'} ${frameLabel} “${frameName}”`;
                    report.summary.summarySentences.push(s);
                    report.summary.totalAttributeChanges++;
                    report.summary.breakingChangesCount++;
                    report.details.push({ target: `${frameLabel} (${frameName})`, prop: '标号字定义', valA: '原存在', valB: '已删除', type: 'removed', impact: 'breaking' });

                    const sigsA = isArinc ? (fA.signals || []) : (fA.subFields || fA.signals || []);
                    sigsA.forEach(sA => {
                        const sDiff = this._createSingleSignalDiff(sA, null, 'deleted', isArinc);
                        fDiff.signals.push(sDiff);
                        fDiff.metrics.signalsDeleted++;
                        fDiff.metrics.signalsInvolved++;
                        fDiff.metrics.attributeChanges += sDiff.changedAttrCount;
                        fDiff.metrics.breaking += sDiff.breakingCount;
                        report.summary.totalSignalsDeleted++;
                        report.summary.totalSignalsInvolved++;
                        report.summary.totalAttributeChanges += sDiff.changedAttrCount;
                        report.summary.breakingChangesCount += sDiff.breakingCount;
                    });
                } else {
                    const nameA = (fA.name || '').trim();
                    const nameB = (fB.name || '').trim();
                    if (nameA && nameB && nameA !== nameB) {
                        const s = `${isArinc ? '标号字' : '字节'} ${frameLabel} 名称由【${nameA}】改为【${nameB}】`;
                        report.summary.summarySentences.push(s);
                        report.summary.totalAttributeChanges++;
                        report.summary.nonBreakingChangesCount++;
                        fDiff.wordChanges.push({ prop: '名称', valA: nameA, valB: nameB, impact: 'non_breaking' });
                        fDiff.metrics.attributeChanges++;
                        fDiff.metrics.nonBreaking++;
                        report.details.push({ target: `${frameLabel}`, prop: '字名称', valA: nameA, valB: nameB, type: 'modified', impact: 'non_breaking', context: pktName });
                    }

                    if (fA.direction && fB.direction && fA.direction !== fB.direction) {
                        const s = `${frameLabel} 方向由 ${fA.direction} 改为 ${fB.direction}`;
                        report.summary.summarySentences.push(s);
                        report.summary.totalAttributeChanges++;
                        report.summary.breakingChangesCount++;
                        fDiff.wordChanges.push({ prop: '方向', valA: fA.direction, valB: fB.direction, impact: 'breaking' });
                        fDiff.metrics.attributeChanges++;
                        fDiff.metrics.breaking++;
                        report.details.push({ target: `${frameLabel}`, prop: '传输方向', valA: fA.direction, valB: fB.direction, type: 'modified', impact: 'breaking' });
                    }

                    if (fA.period !== undefined && fB.period !== undefined && fA.period !== fB.period) {
                        const s = `${frameLabel} 周期由 ${fA.period}ms 改为 ${fB.period}ms`;
                        report.summary.summarySentences.push(s);
                        report.summary.totalAttributeChanges++;
                        report.summary.nonBreakingChangesCount++;
                        fDiff.wordChanges.push({ prop: '周期', valA: `${fA.period}ms`, valB: `${fB.period}ms`, impact: 'non_breaking' });
                        fDiff.metrics.attributeChanges++;
                        fDiff.metrics.nonBreaking++;
                        report.details.push({ target: `${frameLabel}`, prop: '传输周期', valA: `${fA.period}ms`, valB: `${fB.period}ms`, type: 'modified', impact: 'non_breaking' });
                    }

                    const sigsA = isArinc ? (fA.signals || []) : (fA.subFields || fA.signals || []);
                    const sigsB = isArinc ? (fB.signals || []) : (fB.subFields || fB.signals || []);

                    const signalDiffs = this._compareSignalsNested(sigsA, sigsB, frameLabel, isArinc, report);
                    fDiff.signals = signalDiffs;

                    signalDiffs.forEach(sd => {
                        if (sd.status === 'added') {
                            fDiff.metrics.signalsAdded++;
                            fDiff.metrics.signalsInvolved++;
                        } else if (sd.status === 'deleted') {
                            fDiff.metrics.signalsDeleted++;
                            fDiff.metrics.signalsInvolved++;
                        } else if (sd.status === 'modified') {
                            fDiff.metrics.signalsModified++;
                            fDiff.metrics.signalsInvolved++;
                        } else {
                            fDiff.metrics.signalsSame++;
                        }
                        fDiff.metrics.attributeChanges += sd.changedAttrCount;
                        fDiff.metrics.breaking += sd.breakingCount;
                        fDiff.metrics.nonBreaking += sd.nonBreakingCount;
                    });

                    const hasSignalChanges = fDiff.metrics.signalsInvolved > 0 || fDiff.metrics.attributeChanges > 0;
                    const hasWordChanges = fDiff.wordChanges.length > 0;

                    if (hasSignalChanges || hasWordChanges) {
                        fDiff.status = 'modified';
                        fDiff.impact = (fDiff.metrics.breaking > 0) ? 'breaking' : 'non_breaking';
                        report.summary.totalModifiedLabels++;
                    } else {
                        fDiff.status = 'same';
                        fDiff.impact = 'none';
                        report.summary.totalUnchangedLabels++;
                    }
                }

                if (isArinc) {
                    fDiff.bitfield = this.generate32BitfieldDiff(fA, fB, fDiff.signals);
                }

                frameDiffs.push(fDiff);
            });

            return frameDiffs;
        },

        _compareSignalsNested(sigsA, sigsB, frameLabel, isArinc, report) {
            const remainingA = [...(sigsA || [])];
            const remainingB = [...(sigsB || [])];
            const paired = [];

            const getBitInfo = (s) => {
                if (!s) return { start: 0, len: 1 };
                const start = parseInt(s.startBit !== undefined && s.startBit !== null ? s.startBit : (s.offset !== undefined ? s.offset : 0), 10) || 0;
                const len = parseInt(s.bitLength || s.bitCount || s.length || s.byteLength || 1, 10) || 1;
                return { start, len };
            };

            for (let i = remainingA.length - 1; i >= 0; i--) {
                const sA = remainingA[i];
                const nameA = (sA.name || '').trim();
                if (!nameA) continue;
                const bitA = getBitInfo(sA);
                const candidateIndices = [];
                remainingB.forEach((sB, bIdx) => {
                    const nameB = (sB.name || '').trim();
                    if (nameB && nameB.toLowerCase() === nameA.toLowerCase()) candidateIndices.push(bIdx);
                });
                if (candidateIndices.length > 0) {
                    let bestBIdx = candidateIndices[0];
                    const exactPosIdx = candidateIndices.find(idx => {
                        const bitB = getBitInfo(remainingB[idx]);
                        return bitB.start === bitA.start && bitB.len === bitA.len;
                    });
                    if (exactPosIdx !== undefined) bestBIdx = exactPosIdx;
                    else {
                        const sameStartIdx = candidateIndices.find(idx => getBitInfo(remainingB[idx]).start === bitA.start);
                        if (sameStartIdx !== undefined) bestBIdx = sameStartIdx;
                    }
                    paired.push({ sA, sB: remainingB[bestBIdx], matchRule: 'name' });
                    remainingA.splice(i, 1);
                    remainingB.splice(bestBIdx, 1);
                }
            }

            for (let i = remainingA.length - 1; i >= 0; i--) {
                const sA = remainingA[i];
                const idA = ((sA.id !== undefined && sA.id !== null ? sA.id : '') + '').trim();
                if (idA && !idA.match(/^(sig|field)_\d+$/i)) {
                    const bIdx = remainingB.findIndex(sB => ((sB.id !== undefined && sB.id !== null ? sB.id : '') + '').trim() === idA);
                    if (bIdx !== -1) {
                        paired.push({ sA, sB: remainingB[bIdx], matchRule: 'id' });
                        remainingA.splice(i, 1);
                        remainingB.splice(bIdx, 1);
                    }
                }
            }

            for (let i = remainingA.length - 1; i >= 0; i--) {
                const sA = remainingA[i];
                const bitA = getBitInfo(sA);
                const bIdx = remainingB.findIndex(sB => {
                    const bitB = getBitInfo(sB);
                    return bitA.start === bitB.start && bitA.len === bitB.len;
                });
                if (bIdx !== -1) {
                    paired.push({ sA, sB: remainingB[bIdx], matchRule: 'bit_position_rename' });
                    remainingA.splice(i, 1);
                    remainingB.splice(bIdx, 1);
                }
            }

            const signalDiffs = [];

            paired.forEach(({ sA, sB, matchRule }) => {
                const attrComparison = this._compareSignalAttributes(sA, sB, isArinc);
                const nameDisplay = sB.name || sA.name || '未命名信号';

                const sDiff = {
                    key: sB.id || sB.key || sA.id || sA.key || `sig_${sB.name || sA.name}`,
                    name: nameDisplay,
                    status: attrComparison.hasChange ? 'modified' : 'same',
                    impact: attrComparison.impact,
                    matchRule,
                    baseSignal: sA,
                    targetSignal: sB,
                    attributes: attrComparison.attrs,
                    changesList: attrComparison.changesList,
                    changedAttrCount: attrComparison.changesList.length,
                    breakingCount: attrComparison.breakingCount,
                    nonBreakingCount: attrComparison.nonBreakingCount
                };
                signalDiffs.push(sDiff);

                if (attrComparison.hasChange) {
                    report.summary.totalSignalsModified++;
                    report.summary.totalSignalsInvolved++;
                    report.summary.totalAttributeChanges += attrComparison.changesList.length;
                    report.summary.breakingChangesCount += attrComparison.breakingCount;
                    report.summary.nonBreakingChangesCount += attrComparison.nonBreakingCount;
                    attrComparison.changesList.forEach(c => {
                        report.summary.summarySentences.push(`“${frameLabel}”信号「${nameDisplay}」${c.prop}由【${c.before}】改为【${c.after}】`);
                        report.details.push({ target: `${frameLabel} > ${nameDisplay}`, prop: c.prop, valA: c.before, valB: c.after, type: 'modified', impact: c.impact });
                    });
                } else {
                    report.summary.totalSignalsSame++;
                }
            });

            remainingB.forEach(sB => {
                const sDiff = this._createSingleSignalDiff(null, sB, 'added', isArinc);
                signalDiffs.push(sDiff);
                report.summary.totalSignalsAdded++;
                report.summary.totalSignalsInvolved++;
                report.summary.totalAttributeChanges += sDiff.changedAttrCount;
                report.summary.nonBreakingChangesCount += sDiff.nonBreakingCount;
                const startB = parseInt(sB.startBit !== undefined && sB.startBit !== null ? sB.startBit : 0, 10);
                const lenB = parseInt(sB.bitLength || sB.bitCount || sB.length || 1, 10) || 1;
                const posStr = isArinc ? (lenB === 1 ? `Bit${startB}` : `B${startB}~B${startB + lenB - 1}`) : `Byte ${startB}`;
                report.summary.summarySentences.push(`“${frameLabel}”新增信号「${sB.name || '未命名'}」 (${posStr}, ${sB.dataType || sB.type || 'BNR'})`);
                report.details.push({ target: `${frameLabel} > ${sB.name || '未命名'}`, prop: '信号新增', valA: '未定义', valB: '新增信号', type: 'added', impact: 'non_breaking' });
            });

            remainingA.forEach(sA => {
                const sDiff = this._createSingleSignalDiff(sA, null, 'deleted', isArinc);
                signalDiffs.push(sDiff);
                report.summary.totalSignalsDeleted++;
                report.summary.totalSignalsInvolved++;
                report.summary.totalAttributeChanges += sDiff.changedAttrCount;
                report.summary.breakingChangesCount += sDiff.breakingCount;
                const startA = parseInt(sA.startBit !== undefined && sA.startBit !== null ? sA.startBit : 0, 10);
                const lenA = parseInt(sA.bitLength || sA.bitCount || sA.length || 1, 10) || 1;
                const posStr = isArinc ? (lenA === 1 ? `Bit${startA}` : `B${startA}~B${startA + lenA - 1}`) : `Byte ${startA}`;
                report.summary.summarySentences.push(`“${frameLabel}”删除信号「${sA.name || '未命名'}」 (${posStr})`);
                report.details.push({ target: `${frameLabel} > ${sA.name || '未命名'}`, prop: '信号删除', valA: '原存在', valB: '已删除', type: 'removed', impact: 'breaking' });
            });

            signalDiffs.sort((a, b) => {
                const bitA = parseInt((a.targetSignal || a.baseSignal || {}).startBit || 0, 10);
                const bitB = parseInt((b.targetSignal || b.baseSignal || {}).startBit || 0, 10);
                return bitA - bitB;
            });

            return signalDiffs;
        },

        _compareSignalAttributes(sA, sB, isArinc) {
            const attrs = {};
            const changesList = [];
            let breakingCount = 0;
            let nonBreakingCount = 0;

            const recordAttr = (key, label, valA, valB, isBreaking = false, formatFn = null) => {
                const strA = (valA !== undefined && valA !== null) ? String(valA).trim() : '';
                const strB = (valB !== undefined && valB !== null) ? String(valB).trim() : '';
                if (strA !== strB) {
                    const impact = isBreaking ? 'breaking' : 'non_breaking';
                    if (isBreaking) breakingCount++;
                    else nonBreakingCount++;
                    const displayBefore = formatFn ? formatFn(valA) : (strA || '-');
                    const displayAfter = formatFn ? formatFn(valB) : (strB || '-');
                    attrs[key] = { changed: true, before: displayBefore, after: displayAfter, impact, label };
                    changesList.push({ key, prop: label, before: displayBefore, after: displayAfter, impact });
                } else {
                    attrs[key] = { changed: false, value: formatFn ? formatFn(valA) : (strA || '-'), label };
                }
            };

            recordAttr('name', '信号名称', (sA ? sA.name : '') || '', (sB ? sB.name : '') || '', false);
            const startA = parseInt(sA && sA.startBit !== undefined && sA.startBit !== null ? sA.startBit : (sA && sA.offset !== undefined ? sA.offset : 0), 10) || 0;
            const startB = parseInt(sB && sB.startBit !== undefined && sB.startBit !== null ? sB.startBit : (sB && sB.offset !== undefined ? sB.offset : 0), 10) || 0;
            recordAttr('startBit', isArinc ? '起始位 (位段偏移)' : '起始字节偏移', startA, startB, true, v => isArinc ? `Bit ${v}` : `Byte ${v}`);

            const lenA = parseInt(sA && (sA.bitLength || sA.bitCount || sA.length || sA.byteLength || 1), 10) || 1;
            const lenB = parseInt(sB && (sB.bitLength || sB.bitCount || sB.length || sB.byteLength || 1), 10) || 1;
            recordAttr('bitLength', isArinc ? '占用位宽' : '字节长度', lenA, lenB, true, v => isArinc ? `${v} 位` : `${v} 字节`);

            const formatBitSpan = (start, len) => isArinc ? (len === 1 ? `Bit${start}` : `B${start}~B${start + len - 1}`) : (len === 1 ? `Byte ${start}` : `Byte ${start}~${start + len - 1}`);
            const rangeA = formatBitSpan(startA, lenA);
            const rangeB = formatBitSpan(startB, lenB);
            attrs.bitRange = { changed: (rangeA !== rangeB), before: rangeA, after: rangeB, value: rangeA, impact: 'breaking', label: isArinc ? '位段范围' : '字节范围' };

            const typeA = String((sA && (sA.dataType || sA.type)) || 'BNR').trim().toUpperCase();
            const typeB = String((sB && (sB.dataType || sB.type)) || 'BNR').trim().toUpperCase();
            recordAttr('dataType', '数据类型', typeA, typeB, true);

            const hasScaleA = sA && ((sA.resolution !== undefined && sA.resolution !== '' && sA.resolution !== null) || (sA.scale !== undefined && sA.scale !== '' && sA.scale !== null));
            const hasScaleB = sB && ((sB.resolution !== undefined && sB.resolution !== '' && sB.resolution !== null) || (sB.scale !== undefined && sB.scale !== '' && sB.scale !== null));
            if (hasScaleA || hasScaleB) {
                const parseScale = (s) => {
                    if (!s) return 1;
                    const raw = (s.resolution !== undefined && s.resolution !== '' && s.resolution !== null) ? s.resolution : (s.scale !== undefined ? s.scale : 1);
                    const num = parseFloat(raw);
                    return isNaN(num) ? 1 : num;
                };
                recordAttr('scale', '分辨率/比例', parseScale(sA), parseScale(sB), true);
            }

            const hasOffA = sA && (sA.offset !== undefined && sA.offset !== null && String(sA.offset).trim() !== '');
            const hasOffB = sB && (sB.offset !== undefined && sB.offset !== null && String(sB.offset).trim() !== '');
            if (hasOffA || hasOffB) {
                recordAttr('offset', '零点偏置', hasOffA ? (parseFloat(sA.offset) || 0) : 0, hasOffB ? (parseFloat(sB.offset) || 0) : 0, true);
            }

            recordAttr('unit', '物理单位', (sA && sA.unit ? String(sA.unit).trim() : '') || '-', (sB && sB.unit ? String(sB.unit).trim() : '') || '-', false);
            recordAttr('description', '说明备注', (sA && (sA.description || sA.remark || sA.comment) ? String(sA.description || sA.remark || sA.comment).trim() : '') || '', (sB && (sB.description || sB.remark || sB.comment) ? String(sB.description || sB.remark || sB.comment).trim() : '') || '', false);

            const dA = (sA && sA.dict && typeof sA.dict === 'object') ? sA.dict : {};
            const dB = (sB && sB.dict && typeof sB.dict === 'object') ? sB.dict : {};
            const keysA = Object.keys(dA);
            const keysB = Object.keys(dB);
            let dictChanged = keysA.length !== keysB.length || keysA.some(k => String(dA[k]).trim() !== String(dB[k]).trim());
            if (dictChanged) {
                nonBreakingCount++;
                attrs.dict = { changed: true, before: `${keysA.length} 项`, after: `${keysB.length} 项`, impact: 'non_breaking', label: '状态字典' };
                changesList.push({ key: 'dict', prop: '状态字典', before: `${keysA.length} 项定义`, after: `${keysB.length} 项定义`, impact: 'non_breaking' });
            } else {
                attrs.dict = { changed: false, value: keysA.length > 0 ? `${keysA.length} 项定义` : '无', label: '状态字典' };
            }

            return { attrs, changesList, hasChange: changesList.length > 0, breakingCount, nonBreakingCount, impact: breakingCount > 0 ? 'breaking' : (nonBreakingCount > 0 ? 'non_breaking' : 'none') };
        },

        _createSingleSignalDiff(sA, sB, status, isArinc) {
            const isAdded = (status === 'added');
            const target = isAdded ? sB : sA;
            const impact = isAdded ? 'non_breaking' : 'breaking';
            const name = (target && target.name) || '未命名信号';
            const startBit = parseInt(target && target.startBit !== undefined ? target.startBit : (target && target.offset !== undefined ? target.offset : 0), 10) || 0;
            const bitLength = parseInt(target && (target.bitLength || target.bitCount || target.length || 1), 10) || 1;
            const dataType = String((target && (target.dataType || target.type)) || 'BNR').trim().toUpperCase();
            const unit = (target && target.unit ? String(target.unit).trim() : '') || '-';
            const rangeStr = isArinc ? (bitLength === 1 ? `Bit${startBit}` : `B${startBit}~B${startBit + bitLength - 1}`) : (bitLength === 1 ? `Byte ${startBit}` : `Byte ${startBit}~${startBit + bitLength - 1}`);

            const attrs = {
                name: { changed: true, before: isAdded ? '未定义' : name, after: isAdded ? name : '已删除', impact, label: '信号名称' },
                startBit: { changed: true, before: isAdded ? '-' : (isArinc ? `Bit ${startBit}` : `Byte ${startBit}`), after: isAdded ? (isArinc ? `Bit ${startBit}` : `Byte ${startBit}`) : '已释放', impact, label: isArinc ? '起始位' : '起始字节' },
                bitLength: { changed: true, before: isAdded ? '-' : (isArinc ? `${bitLength} 位` : `${bitLength} 字节`), after: isAdded ? (isArinc ? `${bitLength} 位` : `${bitLength} 字节`) : '-', impact, label: isArinc ? '占用位宽' : '字节长度' },
                bitRange: { changed: true, before: isAdded ? '-' : rangeStr, after: isAdded ? rangeStr : '已释放', impact, label: isArinc ? '位段范围' : '字节范围' },
                dataType: { changed: true, before: isAdded ? '-' : dataType, after: isAdded ? dataType : '-', impact, label: '数据类型' },
                unit: { changed: true, before: isAdded ? '-' : unit, after: isAdded ? unit : '-', impact, label: '物理单位' }
            };

            return {
                key: target.id || target.key || `sig_${name}_${startBit}`,
                name,
                status,
                impact,
                baseSignal: sA,
                targetSignal: sB,
                attributes: attrs,
                changesList: [{ prop: isAdded ? '新增信号' : '删除信号', before: isAdded ? '未定义' : name, after: isAdded ? name : '已删除', impact }],
                changedAttrCount: 1,
                breakingCount: isAdded ? 0 : 1,
                nonBreakingCount: isAdded ? 1 : 0
            };
        },

        generate32BitfieldDiff(wA, wB, signalsDiff) {
            const beforeBits = [];
            const afterBits = [];
            const defaultRole = (b) => b <= 8 ? 'Label 标号' : ((b === 9 || b === 10) ? 'SDI' : (b <= 29 ? '数据位段' : ((b === 30 || b === 31) ? 'SSM' : (b === 32 ? '奇偶校验 (P)' : '未定义'))));

            for (let b = 1; b <= 32; b++) {
                beforeBits.push({ bit: b, role: defaultRole(b), status: b <= 8 ? 'fixed' : (b === 32 ? 'parity' : 'empty'), signalName: b <= 8 ? 'Label 标号' : (b === 32 ? 'Parity' : ''), impact: 'none' });
                afterBits.push({ bit: b, role: defaultRole(b), status: b <= 8 ? 'fixed' : (b === 32 ? 'parity' : 'empty'), signalName: b <= 8 ? 'Label 标号' : (b === 32 ? 'Parity' : ''), impact: 'none' });
            }

            (signalsDiff || []).forEach(sd => {
                if (sd.status === 'same') {
                    const s = sd.baseSignal || sd.targetSignal;
                    const start = parseInt(s.startBit, 10) || 11;
                    const len = parseInt(s.bitLength || s.bitCount || s.length || 1, 10) || 1;
                    for (let b = start; b < start + len && b <= 32; b++) {
                        if (b >= 1) {
                            beforeBits[b - 1] = { bit: b, role: '数据', status: 'same', signalName: s.name || sd.name, impact: 'none', range: `B${start}~B${start + len - 1}` };
                            afterBits[b - 1] = { bit: b, role: '数据', status: 'same', signalName: s.name || sd.name, impact: 'none', range: `B${start}~B${start + len - 1}` };
                        }
                    }
                } else if (sd.status === 'deleted' && sd.baseSignal) {
                    const s = sd.baseSignal;
                    const start = parseInt(s.startBit, 10) || 11;
                    const len = parseInt(s.bitLength || s.bitCount || s.length || 1, 10) || 1;
                    for (let b = start; b < start + len && b <= 32; b++) {
                        if (b >= 1) beforeBits[b - 1] = { bit: b, role: '数据', status: 'deleted', signalName: `${s.name || sd.name} (已释放/删除)`, impact: 'breaking', range: `B${start}~B${start + len - 1}` };
                    }
                } else if (sd.status === 'added' && sd.targetSignal) {
                    const s = sd.targetSignal;
                    const start = parseInt(s.startBit, 10) || 11;
                    const len = parseInt(s.bitLength || s.bitCount || s.length || 1, 10) || 1;
                    for (let b = start; b < start + len && b <= 32; b++) {
                        if (b >= 1) afterBits[b - 1] = { bit: b, role: '数据', status: 'added', signalName: `${s.name || sd.name} (新增占用)`, impact: 'non_breaking', range: `B${start}~B${start + len - 1}` };
                    }
                } else if (sd.status === 'modified') {
                    const sA = sd.baseSignal;
                    const sB = sd.targetSignal;
                    const startA = parseInt(sA ? sA.startBit : 0, 10) || 11;
                    const lenA = parseInt(sA ? (sA.bitLength || sA.bitCount || sA.length || 1) : 1, 10) || 1;
                    const startB = parseInt(sB ? sB.startBit : 0, 10) || 11;
                    const lenB = parseInt(sB ? (sB.bitLength || sB.bitCount || sB.length || 1) : 1, 10) || 1;
                    const modImpact = (startA !== startB || lenA !== lenB) ? 'breaking' : sd.impact;
                    if (sA) {
                        for (let b = startA; b < startA + lenA && b <= 32; b++) {
                            if (b >= 1) beforeBits[b - 1] = { bit: b, role: '数据', status: 'modified', signalName: `${sA.name || sd.name} (改动前 B${startA}~B${startA + lenA - 1})`, impact: modImpact, range: `B${startA}~B${startA + lenA - 1}` };
                        }
                    }
                    if (sB) {
                        for (let b = startB; b < startB + lenB && b <= 32; b++) {
                            if (b >= 1) afterBits[b - 1] = { bit: b, role: '数据', status: 'modified', signalName: `${sB.name || sd.name} (改动后 B${startB}~B${startB + lenB - 1})`, impact: modImpact, range: `B${startB}~B${startB + lenB - 1}` };
                        }
                    }
                }
            });

            return { beforeBits, afterBits };
        }
    };

    ProtoView.DiffEngine = DiffEngine;
    global.DiffEngine = DiffEngine;

})(window);
