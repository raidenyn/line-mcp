## ADDED Requirements

### Requirement: Repeated analysis
The same request to `analyze_transactions` SHALL give the same figures, groups and filters again as long as the owner changed nothing, LINE returns the same messages, no template was edited, no missing rate arrived and the day in the owner's timezone is the same. A restart of the server and a failed catch-up SHALL change none of them; a failed catch-up SHALL only add `incomplete`.

#### Scenario: After a restart
- **WHEN** a finished week by category, a category by month and a tag by category are asked for, the server is restarted, and the same requests are made again on the same day
- **THEN** the answers are equal but for `last_caught_up_at` in `sources`

#### Scenario: During an outage
- **WHEN** LINE cannot be read and a request is made that was answered before
- **THEN** the answer has the same figures, groups and filters, and `incomplete` names the source with the error
