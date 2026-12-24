# Retrospective

- **Wins**: Probing the live gateway with fake tokens separated "LINE limit" from "our defect" without any credentials.
- **Misses**: The mock LINE server had encoded our wrong request as the contract, so green tests hid the defect. Issue #49 had already named it.
- **Plan deviations**: None in scope. The review rounds added the handling of a login that races a refresh.
- **Surprises**: A 10 ms timing test in `bank-mcp` kept the gate red on a busy machine until #202.
- **Promote candidates**: Take a mock's contract from the captured client, not from our implementation.
