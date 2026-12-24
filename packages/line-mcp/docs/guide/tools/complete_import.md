# complete_import

**When to use:** To finalize a chat history import after uploading the export file via `initiate_import`.

**Prerequisites:** `initiate_import` must have run and the export file must have been uploaded to the returned `upload_url`.

**Next steps:** Imported messages are now in the cache. `sample_messages` includes the imported history, and `list_transactions` ingests it when the chat is a ledger source.

**Key parameters:**
- `file_ref_id`: from the curl response after uploading the export file
- `timezone`: IANA timezone name (e.g. `"Asia/Bangkok"`). **Always ask the user explicitly** — LINE exports use local time with no timezone marker, so an incorrect timezone shifts all timestamps.
- `chat_mid`: optional; used to override auto-detection when the tool returns candidate MIDs

**Result:** JSON with a `status`. `success` comes with `parsed` and `imported` (messages in the file, and those that were new), `chat_mid`, `chat_name` and `date_range`: `from` and `to` are the times of the first and the last message, in UTC. `needs_info` comes with `missing` and a `message`. The answer of the upload also has `chat_name`, the chat that the file is of.

**Avoid:** Don't guess the timezone — ask the user explicitly before calling. If `complete_import` returns `status: "needs_info"`, read its `message` field and ask the user for the missing information before retrying.
