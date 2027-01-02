# line-session-refresh Specification

## Purpose

Defines how the LINE client renews its access token, before expiry or when LINE demands it, so that a stored login keeps working without a new QR login for as long as LINE accepts its refresh token.

## Requirements

### Requirement: Refresh request is authorized and signed
The LINE client SHALL send a token refresh with the current access token in `x-line-access` and with an `x-hmac` signature computed over that same token, the path and the body, also when that access token has expired. A token is close to expiry in the second half of its lifetime, at most 24 hours before it expires; when its issue time is unknown, 24 hours before it expires.

#### Scenario: Token close to expiry
- **WHEN** a request is made while the access token is close to expiry
- **THEN** the client first sends a refresh carrying `x-line-access` with the current access token and a valid `x-hmac`, and sends the request with the renewed token

#### Scenario: Token already expired
- **WHEN** a request is made after the access token has expired
- **THEN** the client sends the same authorized and signed refresh before the request

#### Scenario: Short-lived token
- **WHEN** a request is made with a new access token that lives 24 hours
- **THEN** no refresh is sent until 12 hours before it expires

### Requirement: Credentials change only after a valid refresh
The client SHALL read the new tokens from the `data` member of LINE's response envelope and SHALL change its credentials, and report them for storage, only when the new access token is a non-empty string and a returned refresh token is one too. When LINE returns no refresh token, the current one SHALL be kept. When a server cannot store renewed credentials, it SHALL keep the new tokens in use and log the failure.

#### Scenario: Enveloped success
- **WHEN** LINE answers a refresh with `{ "code": 0, "message": "OK", "data": { "accessToken", "refreshToken" } }`
- **THEN** both new tokens are used and reported for storage

#### Scenario: Success without a token
- **WHEN** LINE answers a refresh with HTTP 200 and no usable access token
- **THEN** the credentials stay unchanged and nothing is reported for storage

#### Scenario: Refresh refused
- **WHEN** LINE answers a refresh with a non-2xx status or a non-zero code
- **THEN** the credentials stay unchanged and the request is still sent with the current access token

#### Scenario: Renewed credentials cannot be stored
- **WHEN** a server renews a login and cannot write it to disk
- **THEN** the request succeeds and the next ones use the new tokens

### Requirement: Refresh demanded by LINE
When LINE rejects a Talk request of a completed login with nested code 119, the client SHALL renew the access token and repeat the request once. A second rejection SHALL be reported to the caller. A request marked as not to be repeated SHALL be sent exactly once: the client SHALL renew the access token for the next request and report the rejection to the caller.

#### Scenario: Demand answered
- **WHEN** LINE rejects a request with nested code 119 although the access token is not close to expiry
- **THEN** the client refreshes, repeats the request with the renewed token and returns its result

#### Scenario: Demand repeated
- **WHEN** the repeated request is rejected with nested code 119 again
- **THEN** the call fails after exactly one refresh and two attempts

#### Scenario: Refresh refused after a demand
- **WHEN** LINE demands a refresh and then refuses it with a non-transient failure
- **THEN** the call fails as not authenticated

#### Scenario: Request that must not be repeated
- **WHEN** LINE rejects a request marked as not to be repeated with nested code 119
- **THEN** the login is renewed for the next request, this one is not sent again, and its caller gets the rejection, also when LINE does not answer the renewal within the time limit

### Requirement: One refresh per token
A renewal SHALL be part of the turn that needs it, and the turns behind it SHALL use the renewed tokens instead of sending the old refresh token again. A renewal that has begun SHALL be finished and stored for the others when its caller gives up. Clients that were built directly with the same login, without a common session, do not share a renewal.

#### Scenario: Overlapping demands
- **WHEN** LINE rejects a request with nested code 119 while other requests of the account wait
- **THEN** one refresh is sent, that request is repeated once, and the waiting ones are sent once with the renewed token

#### Scenario: Late client
- **WHEN** a second client of the same session sends a request after the first client finished a refresh
- **THEN** it uses the renewed tokens and sends no refresh

#### Scenario: Caller gives up during a refresh
- **WHEN** the caller gives up after its renewal began
- **THEN** it gets its answer at once, the renewal is finished and stored, and the next request uses the new tokens

### Requirement: Refresh outcome is logged
The client SHALL log each refresh that succeeds or that LINE refuses. For a refused refresh the log SHALL also name LINE's code and nested code when LINE's answer has them as integers. No log line SHALL contain a token, a certificate or an account id.

#### Scenario: Refused refresh
- **WHEN** LINE refuses a refresh
- **THEN** the log names the failure status and contains no token

#### Scenario: Refused refresh with a LINE code
- **WHEN** LINE refuses a refresh with HTTP 400 and code 10201
- **THEN** the log names HTTP 400, the refresh path and code 10201

### Requirement: One queue per account
Within one server, all requests sent with the login of one LINE account SHALL go through one session, which holds its only current login, and SHALL run one at a time in the order they came. One turn SHALL be one HTTP request with its signing, renewal and repeat, and SHALL read the login when it starts. Different accounts SHALL NOT wait for each other's network answers. Servers with different data roots in one process SHALL NOT share a session.

#### Scenario: Request between two pages
- **WHEN** a read walks through several pages of history and another request of the same account arrives
- **THEN** that request is sent between two pages

#### Scenario: Two accounts
- **WHEN** a request of one account gets no answer from LINE
- **THEN** the requests of another account are answered

#### Scenario: Caller gives up while it waits
- **WHEN** a caller gives up before the turn of its request
- **THEN** it gets its answer at once and nothing is sent for it

#### Scenario: Two data roots
- **WHEN** two servers in one process hold the same account on two data roots and one of them renews its login
- **THEN** the login of the other one is unchanged, in use and on disk

### Requirement: New login is installed by the queue
A QR login SHALL run outside the queue until LINE has named the account. Its later requests SHALL be turns of that account's queue, signed with the new login's own tokens and never renewed. One last turn SHALL save the new login and then put it in use, and the authorization code SHALL exist only after that turn. When saving fails, the old login SHALL stay in use and the login SHALL be reported as failed.

#### Scenario: Login during a renewal
- **WHEN** a new login of an account completes while LINE has not answered a renewal of the same account yet
- **THEN** the new login is the one on disk and in use afterwards

#### Scenario: Login while requests wait
- **WHEN** a new login is installed while requests wait in the queue
- **THEN** the requests behind it use the new login

#### Scenario: Login page waits for its turn
- **WHEN** a login reaches the login page's last step while another turn of the account runs
- **THEN** the page gets no authorization code until the login is saved and in use

#### Scenario: Login cannot be saved
- **WHEN** the new login cannot be written to disk
- **THEN** the old login stays in use and the login page reports the failure

### Requirement: Time limits
A turn SHALL end 60 seconds after it started, an image download with its body after 60 seconds, and a long poll of a login after 180 seconds. The caller SHALL then learn that LINE did not answer in time, unless "Refresh demanded by LINE" names another failure. An ended turn SHALL submit and repeat nothing, and change neither the session nor the disk; a write of the login that has begun SHALL be finished first. An image download SHALL NOT wait in a queue or hold one.

#### Scenario: Request that hangs
- **WHEN** LINE never answers a request
- **THEN** the request fails after 60 seconds and the next request of the account is sent

#### Scenario: Image download that hangs
- **WHEN** an image download does not finish
- **THEN** it fails after 60 seconds, and the requests of the account were sent meanwhile

#### Scenario: Late signature
- **WHEN** a signature is finished after the time limit of its request and after a newer login
- **THEN** the request is not submitted

#### Scenario: Late renewal
- **WHEN** LINE answers a renewal after the time limit and after a newer login
- **THEN** the answer changes nothing in the session or on disk, and no request is repeated

#### Scenario: Limit during a write
- **WHEN** the time limit passes while a login is being written
- **THEN** the turn ends after the write, and the file is complete

### Requirement: Signing never blocks
The signing sandbox SHALL be treated as broken when it leaves a command without an answer for 10 seconds, or when its start fails or takes longer than 30 seconds. The command and every later one SHALL then fail at once with a text that asks for a restart of the server. After a failed start the process's global `fetch` SHALL be the original one.

#### Scenario: Command without an answer
- **WHEN** the sandbox does not answer a command within 10 seconds
- **THEN** this and every later request that must be signed fails with a text that asks for a restart of the server

#### Scenario: Sandbox does not start
- **WHEN** the sandbox does not report that it is loaded, or does not answer its first command, within 30 seconds
- **THEN** every request that must be signed fails with that text, and the global `fetch` is the original one

### Requirement: Each login signs with its own key
Every signature SHALL be made with the storage key of the login whose token it covers, decided by the whole key material and not only by the account.

#### Scenario: Two logins of one account
- **WHEN** requests of an old and a new login of one account with different key material are signed by turns, and saving the new login then fails
- **THEN** each request is signed with the key of its own login, and the later requests with the key of the old one
