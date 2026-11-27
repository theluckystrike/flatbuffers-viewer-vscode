'use strict';
// Offline parser, compatibility auditor, differ and reference exporter for *.fbs FlatBuffers schemas.
// Plain JavaScript, zero flatc binary, zero shell or network calls.

const SCALAR_TYPES = new Set([
  'bool', 'byte', 'ubyte', 'short', 'ushort', 'int', 'uint', 'long', 'ulong',
  'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'uint64',
  'float', 'float32', 'double', 'float64',
]);

const SCALAR_SIZES = {
  bool: 1, byte: 1, ubyte: 1, int8: 1, uint8: 1,
  short: 2, ushort: 2, int16: 2, uint16: 2,
  int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4,
  long: 8, ulong: 8, int64: 8, uint64: 8, double: 8, float64: 8,
};

function stripBlockCommentsPreserveLines(src) {
  let out = '';
  let inBlock = false;
  let inStr = false;
  let quote = '';
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        out += '  ';
        i += 1;
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
      continue;
    }
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) {
        out += next;
        i += 1;
      } else if (ch === quote) {
        inStr = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      out += '  ';
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      if (i < src.length) out += '\n';
      continue;
    }
    out += ch;
  }
  return out;
}

function parseAttributes(attrText) {
  const attrs = {};
  if (!attrText) return attrs;
  const parts = attrText.split(',').map((s) => s.trim()).filter(Boolean);
  for (const part of parts) {
    const m = part.match(/^([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*:\s*(.+))?$/);
    if (m) {
      const k = m[1];
      const v = m[2] !== undefined ? m[2].trim().replace(/^["']|["']$/g, '') : true;
      attrs[k] = v;
    }
  }
  return attrs;
}

function parseFields(blockText, startLine, parentKind, parentName) {
  const fields = [];
  const rawLines = blockText.split(/\r?\n/);
  let autoId = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = startLine + i;
    const trimmed = rawLines[i].trim();
    if (!trimmed || trimmed === '{' || trimmed === '}') continue;
    // Strip trailing semicolon
    const stmt = trimmed.replace(/;+\s*$/, '').trim();
    if (!stmt) continue;

    // Match: field_name : type [= default] [(attrs)]
    const m = stmt.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*([^=();]+?)(?:\s*=\s*([^();]+?))?(?:\s*\(([^)]*)\))?\s*$/);
    if (!m) continue;
    const name = m[1];
    const type = m[2].trim();
    const defaultVal = m[3] !== undefined ? m[3].trim() : '';
    const attrs = parseAttributes(m[4] || '');
    const explicitId = attrs.id !== undefined && /^-?\d+$/.test(String(attrs.id)) ? Number(attrs.id) : null;
    const id = explicitId !== null ? explicitId : autoId;
    autoId = Math.max(autoId, id) + 1;
    const isDeprecated = Boolean(attrs.deprecated);
    const isRequired = Boolean(attrs.required);
    const isKey = Boolean(attrs.key);
    const isVector = /^\[.+\]$/.test(type);
    const baseType = isVector ? type.slice(1, -1).trim() : type;
    const attrList = Object.entries(attrs).map(([k, v]) => (v === true ? k : `${k}:${v}`));

    fields.push({
      parentKind,
      parentName,
      line: lineNo,
      name,
      type,
      baseType,
      isVector,
      id,
      explicitId,
      defaultVal,
      attrs,
      attrSummary: attrList.join(', '),
      isDeprecated,
      isRequired,
      isKey,
      raw: trimmed,
    });
  }
  return fields;
}

function parseEnumValues(blockText, startLine) {
  const values = [];
  const rawLines = blockText.split(/\r?\n/);
  let nextVal = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = startLine + i;
    const cleaned = rawLines[i].replace(/^\s*\{|\}\s*$/g, '').trim();
    if (!cleaned) continue;
    const entries = cleaned.split(',').map((s) => s.trim()).filter(Boolean);
    for (const entry of entries) {
      const m = entry.match(/^([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*=\s*(-?\d+|0x[0-9a-fA-F]+))?/);
      if (!m) continue;
      const val = m[2] !== undefined ? Number(m[2]) : nextVal;
      nextVal = val + 1;
      values.push({ name: m[1], value: val, line: lineNo });
    }
  }
  return values;
}

function parseUnionMembers(blockText, startLine) {
  const members = [];
  const rawLines = blockText.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = startLine + i;
    const cleaned = rawLines[i].replace(/^\s*\{|\}\s*$/g, '').trim();
    if (!cleaned) continue;
    const entries = cleaned.split(',').map((s) => s.trim()).filter(Boolean);
    for (const entry of entries) {
      const m = entry.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)(?:\s*:\s*([a-zA-Z_][a-zA-Z0-9_.]*))?/);
      if (m) members.push({ name: m[1], type: m[2] || m[1], line: lineNo });
    }
  }
  return members;
}

function parseRpcMethods(blockText, startLine, serviceName) {
  const methods = [];
  const rawLines = blockText.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = startLine + i;
    const trimmed = rawLines[i].trim().replace(/;+\s*$/, '');
    if (!trimmed || trimmed === '{' || trimmed === '}') continue;
    const m = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*([a-zA-Z_][a-zA-Z0-9_.]*)\s*\)\s*:\s*([a-zA-Z_][a-zA-Z0-9_.]*)(?:\s*\(([^)]*)\))?/);
    if (!m) continue;
    const attrs = parseAttributes(m[4] || '');
    methods.push({
      serviceName,
      line: lineNo,
      name: m[1],
      requestType: m[2],
      responseType: m[3],
      streaming: attrs.streaming || 'none',
      attrs,
      raw: trimmed,
    });
  }
  return methods;
}

function parseFbsSchema(buf, fileName = 'schema.fbs') {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
  const clean = stripBlockCommentsPreserveLines(text);
  const rawLines = text.split(/\r?\n/);
  const lines = clean.split(/\r?\n/);

  let namespace = '';
  const includes = [];
  let rootType = '';
  let fileIdentifier = '';
  let fileExtension = '';
  const customAttributes = [];
  const declarations = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    const lineNo = i + 1;
    if (!line) continue;

    let m = line.match(/^namespace\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*;/);
    if (m) {
      namespace = m[1];
      continue;
    }
    m = line.match(/^include\s+"([^"]+)"\s*;/);
    if (m) {
      includes.push({ path: m[1], line: lineNo });
      continue;
    }
    m = line.match(/^root_type\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*;/);
    if (m) {
      rootType = m[1];
      continue;
    }
    m = line.match(/^file_identifier\s+"([^"]*)"\s*;/);
    if (m) {
      fileIdentifier = m[1];
      continue;
    }
    m = line.match(/^file_extension\s+"([^"]*)"\s*;/);
    if (m) {
      fileExtension = m[1];
      continue;
    }
    m = line.match(/^attribute\s+"([^"]+)"\s*;/);
    if (m) {
      customAttributes.push({ name: m[1], line: lineNo });
      continue;
    }

    // Block declarations: table, struct, enum, union, rpc_service
    const dm = line.match(/^(table|struct|enum|union|rpc_service)\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*:\s*([a-zA-Z_][a-zA-Z0-9_]*))?(?:\s*\(([^)]*)\))?/);
    if (dm) {
      const kind = dm[1];
      const name = dm[2];
      const baseType = dm[3] || '';
      const declAttrs = parseAttributes(dm[4] || '');

      let endIdx = i;
      let depth = 0;
      let sawBrace = false;
      for (let j = i; j < lines.length; j += 1) {
        for (const ch of lines[j]) {
          if (ch === '{') { depth += 1; sawBrace = true; }
          else if (ch === '}') depth -= 1;
        }
        endIdx = j;
        if (sawBrace && depth <= 0) break;
      }

      const blockClean = lines.slice(i, endIdx + 1).join('\n');
      const openPos = blockClean.indexOf('{');
      const closePos = blockClean.lastIndexOf('}');
      const inner = openPos >= 0 && closePos > openPos ? blockClean.slice(openPos + 1, closePos) : '';
      const innerOffset = openPos >= 0 ? blockClean.slice(0, openPos).split('\n').length - 1 : 0;
      const blockStartLine = lineNo + innerOffset;

      const rawBlock = rawLines.slice(i, endIdx + 1).join('\n');
      let fields = [];
      let enumValues = [];
      let unionMembers = [];
      let methods = [];

      if (kind === 'table' || kind === 'struct') {
        fields = parseFields(inner, blockStartLine, kind, name);
      } else if (kind === 'enum') {
        enumValues = parseEnumValues(inner, blockStartLine);
      } else if (kind === 'union') {
        unionMembers = parseUnionMembers(inner, blockStartLine);
      } else if (kind === 'rpc_service') {
        methods = parseRpcMethods(inner, blockStartLine, name);
      }

      declarations.push({
        index: declarations.length + 1,
        kind,
        name,
        baseType,
        declAttrs,
        line: lineNo,
        endLine: endIdx + 1,
        fields,
        enumValues,
        unionMembers,
        methods,
        raw: rawBlock,
        findings: [],
      });
      i = endIdx;
    }
  }

  // Known type lookup for struct validation
  const kindByName = new Map();
  for (const d of declarations) kindByName.set(d.name, d.kind);

  const findings = [];
  const addFinding = (decl, severity, category, rule, line, target, message) => {
    const f = { severity, category, rule, line, target, message };
    findings.push(f);
    if (decl) decl.findings.push(f);
  };

  const tables = declarations.filter((d) => d.kind === 'table');
  const structs = declarations.filter((d) => d.kind === 'struct');
  const enums = declarations.filter((d) => d.kind === 'enum');
  const unions = declarations.filter((d) => d.kind === 'union');
  const services = declarations.filter((d) => d.kind === 'rpc_service');

  // 1. Missing root_type when tables exist
  if (tables.length > 0 && !rootType) {
    addFinding(
      tables[0],
      'warning',
      'Schema',
      'missing-root-type',
      1,
      fileName,
      'Schema defines tables but omits a root_type declaration.',
    );
  }

  // 2. Per-table and per-struct checks
  for (const d of declarations) {
    if (d.kind === 'table') {
      const seenIds = new Map();
      const explicitIds = [];
      const seenNames = new Map();

      for (const f of d.fields) {
        if (f.explicitId !== null) explicitIds.push({ id: f.explicitId, field: f });

        // Duplicate field ID
        if (seenIds.has(f.id)) {
          const prev = seenIds.get(f.id);
          addFinding(
            d,
            'error',
            'Wire Compatibility',
            'duplicate-field-id',
            f.line,
            `${d.name}.${f.name}`,
            `Field "${f.name}" reuses field ID ${f.id} already assigned to "${prev.name}" (line ${prev.line}).`,
          );
          if (prev.isDeprecated || f.isDeprecated) {
            addFinding(
              d,
              'error',
              'Wire Compatibility',
              'deprecated-field-reuse',
              f.line,
              `${d.name}.${f.name}`,
              `Deprecated field slot ID ${f.id} ("${prev.name}") is reused by "${f.name}"; deprecated FlatBuffers slots must remain reserved.`,
            );
          }
        } else {
          seenIds.set(f.id, f);
        }

        // Duplicate field name with deprecated
        if (seenNames.has(f.name)) {
          const prev = seenNames.get(f.name);
          if (prev.isDeprecated || f.isDeprecated) {
            addFinding(
              d,
              'error',
              'Wire Compatibility',
              'deprecated-field-reuse',
              f.line,
              `${d.name}.${f.name}`,
              `Deprecated field name "${f.name}" (line ${prev.line}) is reused in table "${d.name}".`,
            );
          }
        } else {
          seenNames.set(f.name, f);
        }
      }

      // Non-sequential explicit id: attributes
      if (explicitIds.length > 0) {
        const uniqueSorted = [...new Set(explicitIds.map((x) => x.id))].sort((a, b) => a - b);
        let nonSeq = uniqueSorted[0] !== 0;
        for (let k = 1; k < uniqueSorted.length; k += 1) {
          if (uniqueSorted[k] !== uniqueSorted[k - 1] + 1) nonSeq = true;
        }
        if (nonSeq) {
          addFinding(
            d,
            'warning',
            'Wire Compatibility',
            'non-sequential-field-id',
            explicitIds[0].field.line,
            d.name,
            `Table "${d.name}" has non-sequential explicit id: attributes (${uniqueSorted.join(', ')}); FlatBuffers requires contiguous 0..N-1 IDs.`,
          );
        }
      }
    }

    if (d.kind === 'struct') {
      for (const f of d.fields) {
        const refKind = kindByName.get(f.baseType);
        const isString = f.baseType === 'string';
        const isNullDefault = f.defaultVal === 'null';
        const isTableOrUnion = refKind === 'table' || refKind === 'union';
        if (isString || f.isVector || isTableOrUnion || isNullDefault || f.isDeprecated) {
          addFinding(
            d,
            'error',
            'Struct Alignment',
            'invalid-struct-nullable',
            f.line,
            `${d.name}.${f.name}`,
            `Struct field "${f.name}: ${f.type}" is nullable, variable-length, or deprecated; FlatBuffers structs allow only fixed-size scalars, enums, or other structs.`,
          );
        }
      }
    }
  }

  // Flatten all fields for the Field ID & Default-Value tab
  const allFields = [];
  for (const d of declarations) {
    if (d.kind === 'table' || d.kind === 'struct') {
      for (const f of d.fields) {
        allFields.push({
          declIndex: d.index,
          parentKind: d.kind,
          parentName: d.name,
          line: f.line,
          id: f.id,
          explicitId: f.explicitId,
          name: f.name,
          type: f.type,
          defaultVal: f.defaultVal || '-',
          attrSummary: f.attrSummary || '-',
          isDeprecated: f.isDeprecated,
          isRequired: f.isRequired,
        });
      }
    }
  }

  const rows = declarations.map((d) => {
    const errorCount = d.findings.filter((f) => f.severity === 'error').length;
    const warningCount = d.findings.filter((f) => f.severity === 'warning').length;
    let memberCount = 0;
    let signature = '';
    if (d.kind === 'table' || d.kind === 'struct') {
      memberCount = d.fields.length;
      signature = `${memberCount} field${memberCount === 1 ? '' : 's'}`;
    } else if (d.kind === 'enum') {
      memberCount = d.enumValues.length;
      signature = `${d.baseType || 'int'} (${memberCount} value${memberCount === 1 ? '' : 's'})`;
    } else if (d.kind === 'union') {
      memberCount = d.unionMembers.length;
      signature = `${memberCount} member${memberCount === 1 ? '' : 's'}`;
    } else if (d.kind === 'rpc_service') {
      memberCount = d.methods.length;
      signature = `${memberCount} RPC method${memberCount === 1 ? '' : 's'}`;
    }

    const attrs = [
      { key: 'Kind', value: d.kind },
      { key: 'Name', value: d.name },
      { key: 'Lines', value: `${d.line}..${d.endLine}` },
      { key: 'Namespace', value: namespace || '(global)' },
      { key: 'Members', value: signature },
    ];
    if (d.name === rootType) attrs.push({ key: 'Role', value: 'root_type' });
    if (d.kind === 'struct') {
      const estBytes = d.fields.reduce((acc, f) => acc + (SCALAR_SIZES[f.baseType] || 0), 0);
      if (estBytes > 0) attrs.push({ key: 'Scalar Bytes (unpadded)', value: `${estBytes} B` });
    }
    if (d.kind === 'table' || d.kind === 'struct') {
      const fieldPreview = d.fields.map((f) => `#${f.id} ${f.name}: ${f.type}${f.defaultVal ? ` = ${f.defaultVal}` : ''}${f.attrSummary ? ` (${f.attrSummary})` : ''}`).join('; ');
      attrs.push({ key: 'Fields', value: fieldPreview || '(none)' });
    } else if (d.kind === 'enum') {
      attrs.push({ key: 'Values', value: d.enumValues.map((v) => `${v.name}=${v.value}`).join(', ') || '(none)' });
    } else if (d.kind === 'union') {
      attrs.push({ key: 'Union Types', value: d.unionMembers.map((u) => u.type).join(', ') || '(none)' });
    } else if (d.kind === 'rpc_service') {
      attrs.push({ key: 'Methods', value: d.methods.map((m) => `${m.name}(${m.requestType}) -> ${m.responseType}`).join('; ') || '(none)' });
    }

    const badge = d.name === rootType ? 'root_type' : (d.kind === 'struct' ? 'fixed' : '');
    const risk = errorCount > 0 ? `${errorCount} error${errorCount === 1 ? '' : 's'}` : (warningCount > 0 ? `${warningCount} warning${warningCount === 1 ? '' : 's'}` : 'ok');

    return {
      index: d.index,
      line: d.line,
      endLine: d.endLine,
      kind: d.kind,
      name: d.name,
      signature,
      memberCount,
      badge,
      risk,
      errorCount,
      warningCount,
      findings: d.findings,
      attrs,
      raw: d.raw,
    };
  });

  const stats = {
    declCount: declarations.length,
    tableCount: tables.length,
    structCount: structs.length,
    enumCount: enums.length,
    unionCount: unions.length,
    rpcCount: services.length,
    fieldCount: allFields.length,
    includeCount: includes.length,
    findingErrors: findings.filter((f) => f.severity === 'error').length,
    findingWarnings: findings.filter((f) => f.severity === 'warning').length,
  };

  return {
    title: fileName,
    namespace: namespace || '(none)',
    includes,
    rootType: rootType || '(missing)',
    fileIdentifier: fileIdentifier || '(none)',
    fileExtension: fileExtension || '(none)',
    customAttributes,
    totalLines: rawLines.length,
    declarations,
    rows,
    fields: allFields,
    findings,
    stats,
  };
}

function buildAuditMarkdown(entries) {
  const out = ['# FlatBuffers Compatibility & Alignment Audit', ''];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const e of entries) {
    totalErrors += e.parsed.stats.findingErrors;
    totalWarnings += e.parsed.stats.findingWarnings;
  }
  out.push(`- **Files audited:** ${entries.length}`);
  out.push(`- **Total errors:** ${totalErrors}`);
  out.push(`- **Total warnings:** ${totalWarnings}`);
  out.push('');

  for (const { fileName, parsed } of entries) {
    out.push(`## ${fileName}`);
    out.push('');
    out.push(`- **Namespace:** \`${parsed.namespace}\` | **root_type:** \`${parsed.rootType}\` | **file_identifier:** \`${parsed.fileIdentifier}\``);
    out.push(`- **Declarations:** ${parsed.stats.tableCount} tables, ${parsed.stats.structCount} structs, ${parsed.stats.enumCount} enums, ${parsed.stats.unionCount} unions, ${parsed.stats.rpcCount} rpc_service (${parsed.stats.fieldCount} fields)`);
    out.push('');
    if (!parsed.findings.length) {
      out.push('No compatibility or alignment findings detected.');
    } else {
      out.push('| Severity | Rule | Line | Target | Message |');
      out.push('| --- | --- | ---: | --- | --- |');
      for (const f of parsed.findings) {
        out.push(`| ${f.severity.toUpperCase()} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message.replace(/\|/g, '\\|')} |`);
      }
    }
    out.push('');
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const out = [
    `# FlatBuffers Schema Diff: ${leftName} -> ${rightName}`,
    '',
    `- **Namespace:** \`${left.namespace}\` -> \`${right.namespace}\``,
    `- **root_type:** \`${left.rootType}\` -> \`${right.rootType}\``,
    `- **file_identifier:** \`${left.fileIdentifier}\` -> \`${right.fileIdentifier}\``,
    '',
    '## Declaration Changes',
    '',
  ];

  const leftMap = new Map(left.declarations.map((d) => [d.name, d]));
  const rightMap = new Map(right.declarations.map((d) => [d.name, d]));
  const breaking = [];
  const added = [];
  const changed = [];

  for (const [name, ld] of leftMap) {
    if (!rightMap.has(name)) {
      breaking.push(`Removed ${ld.kind} \`${name}\` (wire-breaking)`);
      continue;
    }
    const rd = rightMap.get(name);
    if (ld.kind !== rd.kind) {
      breaking.push(`Changed kind of \`${name}\`: ${ld.kind} -> ${rd.kind} (wire-breaking)`);
      continue;
    }
    if (ld.kind === 'table' || ld.kind === 'struct') {
      const lfByName = new Map(ld.fields.map((f) => [f.name, f]));
      const rfByName = new Map(rd.fields.map((f) => [f.name, f]));
      for (const [fn, lf] of lfByName) {
        if (!rfByName.has(fn)) {
          breaking.push(`Removed field \`${name}.${fn}\` (ID ${lf.id}, type \`${lf.type}\`)`);
        } else {
          const rf = rfByName.get(fn);
          if (lf.id !== rf.id) breaking.push(`Field ID changed on \`${name}.${fn}\`: ${lf.id} -> ${rf.id} (wire-breaking)`);
          if (lf.type !== rf.type) breaking.push(`Field type changed on \`${name}.${fn}\`: \`${lf.type}\` -> \`${rf.type}\` (wire-breaking)`);
          if (lf.defaultVal !== rf.defaultVal) changed.push(`Default changed on \`${name}.${fn}\`: \`${lf.defaultVal || '(none)'}\` -> \`${rf.defaultVal || '(none)'}\``);
        }
      }
      for (const [fn, rf] of rfByName) {
        if (!lfByName.has(fn)) {
          if (ld.kind === 'struct') breaking.push(`Added field \`${name}.${fn}\` to fixed struct (wire-breaking)`);
          else added.push(`Added field \`${name}.${fn}\` (ID ${rf.id}, type \`${rf.type}\`)`);
        }
      }
    }
  }
  for (const [name, rd] of rightMap) {
    if (!leftMap.has(name)) added.push(`Added ${rd.kind} \`${name}\``);
  }

  out.push('### Wire-Breaking Changes');
  out.push(breaking.length ? breaking.map((b) => `- ${b}`).join('\n') : '- None detected.');
  out.push('');
  out.push('### Additive / Compatible Changes');
  out.push(added.length ? added.map((a) => `- ${a}`).join('\n') : '- None.');
  out.push('');
  out.push('### Other Changes');
  out.push(changed.length ? changed.map((c) => `- ${c}`).join('\n') : '- None.');
  out.push('');
  out.push('## Compatibility Finding Deltas');
  out.push(`- **${leftName}:** ${left.stats.findingErrors} errors, ${left.stats.findingWarnings} warnings`);
  out.push(`- **${rightName}:** ${right.stats.findingErrors} errors, ${right.stats.findingWarnings} warnings`);
  out.push('');
  return out.join('\n');
}

function csvEsc(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildSchemaReferenceCsv(parsed) {
  const lines = ['parent_kind,parent_name,field_id,field_name,type,default_value,attributes,line'];
  for (const f of parsed.fields) {
    lines.push([
      f.parentKind, f.parentName, f.id, f.name, f.type, f.defaultVal === '-' ? '' : f.defaultVal, f.attrSummary === '-' ? '' : f.attrSummary, f.line,
    ].map(csvEsc).join(','));
  }
  return lines.join('\n') + '\n';
}

function buildSchemaReferenceMarkdown(parsed, fileName) {
  const out = [
    `# FlatBuffers Schema Reference: ${fileName}`,
    '',
    `- **Namespace:** \`${parsed.namespace}\``,
    `- **root_type:** \`${parsed.rootType}\``,
    `- **file_identifier:** \`${parsed.fileIdentifier}\``,
    `- **Declarations:** ${parsed.stats.declCount} (${parsed.stats.tableCount} tables, ${parsed.stats.structCount} structs, ${parsed.stats.enumCount} enums, ${parsed.stats.unionCount} unions, ${parsed.stats.rpcCount} rpc_service)`,
    '',
    '## Tables & Structs Field Reference',
    '',
    '| Parent | Kind | ID | Field | Type | Default | Attributes | Line |',
    '| --- | --- | ---: | --- | --- | --- | --- | ---: |',
  ];
  for (const f of parsed.fields) {
    out.push(`| \`${f.parentName}\` | ${f.parentKind} | ${f.id} | \`${f.name}\` | \`${f.type}\` | \`${f.defaultVal}\` | ${f.attrSummary} | ${f.line} |`);
  }
  out.push('');
  return out.join('\n');
}

module.exports = {
  SCALAR_TYPES,
  parseFbsSchema,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildSchemaReferenceCsv,
  buildSchemaReferenceMarkdown,
};
