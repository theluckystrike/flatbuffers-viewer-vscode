'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseFbsSchema,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildSchemaReferenceCsv,
  buildSchemaReferenceMarkdown,
} = require('../src/fbs');
const { FbsViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

test('parses telemetry-events.fbs and flags duplicate ID, deprecated reuse, non-sequential IDs, missing root_type and invalid struct nullable', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'telemetry-events.fbs'));
  const parsed = parseFbsSchema(buf, 'telemetry-events.fbs');
  assert.equal(parsed.namespace, 'acme.telemetry');
  assert.equal(parsed.fileIdentifier, 'TEL1');
  assert.equal(parsed.rootType, '(missing)');
  assert.equal(parsed.includes.length, 1);
  assert.ok(parsed.stats.tableCount >= 3);
  assert.equal(parsed.stats.structCount, 1);
  assert.equal(parsed.stats.enumCount, 1);
  assert.equal(parsed.stats.unionCount, 1);
  assert.equal(parsed.stats.rpcCount, 1);
  const rules = new Set(parsed.findings.map((f) => f.rule));
  assert.ok(rules.has('missing-root-type'));
  assert.ok(rules.has('duplicate-field-id'));
  assert.ok(rules.has('deprecated-field-reuse'));
  assert.ok(rules.has('non-sequential-field-id'));
  assert.ok(rules.has('invalid-struct-nullable'));
});

test('parses clean-orders.fbs with root_type and zero findings', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean-orders.fbs'));
  const parsed = parseFbsSchema(buf, 'clean-orders.fbs');
  assert.equal(parsed.namespace, 'acme.orders');
  assert.equal(parsed.rootType, 'OrderEnvelope');
  assert.equal(parsed.fileIdentifier, 'ORD1');
  assert.equal(parsed.findings.length, 0);
});

test('FbsViewModel filters by kind, findings and text', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'telemetry-events.fbs'));
  const parsed = parseFbsSchema(buf, 'telemetry-events.fbs');
  const vm = new FbsViewModel(parsed, 'telemetry-events.fbs', buf.length);
  assert.equal(vm.setFilter({ text: '', kind: 'struct' }), 1);
  assert.equal(vm.setFilter({ text: '', kind: 'rpc_service' }), 1);
  assert.ok(vm.setFilter({ text: '', kind: 'findings' }) >= 2);
  assert.equal(vm.setFilter({ text: 'sample_rate', kind: '' }), 1);
  const det = vm.detail(1);
  assert.ok(det && det.name === 'Severity');
});

test('Pro report builders produce audit Markdown, diff Markdown, CSV and Markdown schema reference', () => {
  const left = parseFbsSchema(fs.readFileSync(path.join(__dirname, '..', 'samples', 'telemetry-events.fbs')), 'telemetry-events.fbs');
  const right = parseFbsSchema(fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean-orders.fbs')), 'clean-orders.fbs');
  const audit = buildAuditMarkdown([{ fileName: 'telemetry-events.fbs', parsed: left }]);
  assert.match(audit, /FlatBuffers Compatibility & Alignment Audit/);
  assert.match(audit, /duplicate-field-id/);
  const diff = buildDiffMarkdown('telemetry-events.fbs', left, 'clean-orders.fbs', right);
  assert.match(diff, /Wire-Breaking Changes/);
  assert.match(diff, /Compatibility Finding Deltas/);
  const csv = buildSchemaReferenceCsv(left);
  assert.match(csv, /^parent_kind,parent_name,field_id,field_name,type,default_value,attributes,line/);
  const md = buildSchemaReferenceMarkdown(left, 'telemetry-events.fbs');
  assert.match(md, /FlatBuffers Schema Reference/);
});

test('editorHtml enforces strict CSP with nonce and no unsafe-inline', () => {
  const html = editorHtml({ cspSource: 'vscode-webview://test', script: 'v.js', styleUri: 'v.css', title: 'telemetry-events.fbs', nonce: 'fbs123' });
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'nonce-fbs123'/);
  assert.doesNotMatch(csp('vscode-webview://test', 'fbs123'), /unsafe-inline/);
});
