'use strict';
module.exports = {
  prefix: 'zovoFbs',
  triesKey: 'zovoFbs.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditSchema', title: 'Audit FlatBuffers compatibility and alignment', command: 'zovoFbs.auditSchema' },
    { id: 'diffSchemas', title: 'Compare two FlatBuffers schema files', command: 'zovoFbs.diffSchemas' },
    { id: 'exportSchemaDocs', title: 'Export FlatBuffers schema reference', command: 'zovoFbs.exportSchemaDocs' },
  ],
};
