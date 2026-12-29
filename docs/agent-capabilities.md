# Offering a plugin action to an assistant

A merchant viewing an order might ask, “Has this order shipped?”
An assistant needs permission to read that order. It can answer without
changing the order or buying a label.

## What exists

[Host’s MCP integration](https://github.com/dinkuskit/host/blob/281bb2604d0ee88a8880a79472c72cd75b6d963e/README.md)
offers four read-only tools through EmDash’s Model Context Protocol (MCP)
endpoint. They list or retrieve catalog items and orders. An administrator
must enable the relevant tool group. The caller also needs the corresponding
grant. These tools cannot issue a refund or buy postage.

## What to test when adding a tool

These are design goals for developers. Each integration needs its own proof.

1. **Open the right resource.** Pass a reference to the selected order, page
   or project. Ask the plugin that owns it to check access on every request.
   Verify that opening it leaves the source unchanged.
2. **Explain only what’s relevant.** Show a short description first. Load the
   selected tool’s input schema and relevant documentation when needed.
   If a plugin is unavailable, say so. An empty order list means something
   different.
3. **Make the effect clear.** Reading, proposing, approving and applying a
   change are separate steps. Ask for explicit review before charging,
   sending mail, buying postage, publishing or deleting. The responsible
   plugin must recheck permission and current state before acting.
4. **Test removal.** Disable the assistant and then the integration.
   Confirm that people can still use the owning plugin and keep their work.

A skill can teach an assistant how to follow this process. A Pi extension
can add a tool. A durable task can retain progress between sessions.
None of these grants access. After a role change, a resumed task must respect
the person’s current EmDash permissions.

See [who owns each operation](../VISION.md#clear-ownership) and the
[store compatibility guide](../COMPATIBILITY.md).
