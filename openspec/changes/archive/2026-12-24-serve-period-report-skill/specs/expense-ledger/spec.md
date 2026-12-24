## MODIFIED Requirements

### Requirement: Removed bank tools
The composed server SHALL NOT offer `get_transactions` or `summarize_transactions`, under these names or as an alias, and SHALL NOT serve a guide for them. A call of one of these names SHALL fail like a call of any unknown tool. No guide, no skill and no tool description SHALL name one of them.

#### Scenario: Call of a removed tool
- **WHEN** a client calls `get_transactions` or `summarize_transactions`
- **THEN** the call fails with the error for an unknown tool, which names the tool as not found

#### Scenario: Guides of removed tools
- **WHEN** a client lists the composed server's resources
- **THEN** there are the overview, one guide for each of the fourteen tools, and the skills with their index, and no other

#### Scenario: Text that agents read
- **WHEN** a client reads every guide, every skill and every tool description of either server
- **THEN** none names a removed tool
