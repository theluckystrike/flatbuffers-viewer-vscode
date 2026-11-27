# FlatBuffers Schema Inspector for VS Code

Inspect `*.fbs` FlatBuffers schema files in VS Code without installing the `flatc` compiler or making any network calls. Large binary serialization schemas can hide duplicate field IDs, missing `root_type` declarations, reused deprecated slots, non-sequential `(id: N)` attributes and invalid nullable or variable-length fields inside fixed `struct` types. This extension parses FlatBuffers schemas locally in plain JavaScript with zero CLI or cloud calls.

![FlatBuffers Schema Inspector showing namespace, root_type, tables, structs, enums, unions, rpc_service definitions, field IDs and static compatibility findings](images/screenshot.png)

## What it opens

- Any `*.fbs` FlatBuffers schema file.
- Any open FlatBuffers file via the Command Palette or Explorer context menu (Open in FlatBuffers Schema Inspector).
- Nothing to install, no `flatc` binary required, no network or cloud calls.

## The free part

- Namespace, include, table, struct, enum, union and `rpc_service` explorer: lists every declaration in one searchable table with line numbers, member counts and risk badges.
- Field ID and default-value table: flattens every table and struct field with its explicit or implicit ID, type, default value and attributes (`deprecated`, `required`, `key`).
- `root_type` and `file_identifier` summary: highlights the schema root type, 4-byte file identifier, file extension and include list at the top of the view.
- Static compatibility findings: flags duplicate field IDs, missing `root_type`, deprecated field reuse, non-sequential `id:` attributes and invalid struct nullable or variable-length fields.

## The Pro tools, with 1 free try

Pro adds the audit, diff and reference export steps: generate a Markdown FlatBuffers compatibility and alignment audit for one file or a folder, compare two `.fbs` files in Markdown for wire-breaking field ID, type, enum and RPC changes, or export a Markdown and CSV table and field reference locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a 500-line `.fbs` schema in plain text makes it easy to miss a duplicate `(id: 2)` on a table, a `string` accidentally added to a fixed `struct`, or a `deprecated` field slot that was quietly reused. A local inspector puts the declaration explorer, field ID table and static compatibility findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-flatbuffers-viewer/](https://vscode.zovo.one/extensions/zovo-flatbuffers-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
