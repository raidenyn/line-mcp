## ADDED Requirements

### Requirement: Decisions after a rollback
When the previous release, v0.2.0, has used a data root of this release and this release opens it again, every decision of the owner SHALL be as it was: categories, tags, merchants, answers, refund marks, acknowledged transactions, decisions on corrections, duplicate marks and the classification trace. Templates and `categories` rows that v0.2.0 wrote in between SHALL be kept.

#### Scenario: Rollback and return
- **WHEN** a data root holds a category, a tag, a merchant and transactions that were answered, acknowledged, tagged and marked as a duplicate, one proposed correction was accepted and one rejected, v0.2.0 saves a template and a legacy category on it, and this release opens it again
- **THEN** the lists, the summary, the labels and the trace are the same as before, no correction is proposed again, the templates are the earlier ones with their reversal hints and the new one, and the legacy category is in the `categories` table

#### Scenario: Previous release on the data root
- **WHEN** v0.2.0 opens a data root with decisions of the owner and a template with a reversal hint
- **THEN** both databases have its definitions beside the tables whose names start with `ledger_`, and its loader returns every active template
