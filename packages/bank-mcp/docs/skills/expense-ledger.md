---
name: expense-ledger
description: Use when the user asks about their own money or bank messages - what they spent or earned, a daily, weekly or monthly report, a category, a trip, a shop or an unknown payment, or a bank statement or card bill to check - or wants to set up or correct their expense ledger. Finds the instructions for the job on the LINE MCP server that keeps the ledger.
---

The LINE MCP server keeps the ledger of the user, and also the skills that say how to work with it.

1. Read the resource `line://skills` of that server before anything else. It says which skill fits which request.
2. Read the skill that fits at its address, and follow it. When none fits, read `line://guide`.

When the server is not connected or refuses the sign-in, tell the user that the ledger cannot be reached until the LINE MCP server is connected and signed in. Give no figures from memory.
