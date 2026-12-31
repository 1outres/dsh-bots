# @loutres/dsh-bots/handoff

A library inside `@loutres/dsh-bots`, not a row. Its code is in `src/handoff/`, its tests in `test/handoff/`.

How a person takes over something a bot operates, and hands it back. The desktop, `android` and `phone` connectors use it; each has a control of its own, so taking over one leaves the bot the others.

- **Control** (`control.ts`): `HumanControl` knows for each bot who operates (the bot, or one viewer of a panel), the bot's open request and what the bot must be told. `take` holds at once, and `settle` says that the person really operates now. `abandon` gives back a take that did not succeed: to the person who operated before, if there is one; to the bot as after a normal return, if that person has gone; and otherwise as if nothing had happened, so an open request goes on waiting.
- **Request** (`await.ts`): `awaitHandoff` asks and waits until a person took over and handed back, declined, or the time ran out.
- **Guard** (`guard.ts`): the `USER_IN_CONTROL` error, and the notes on the first result after a person operated.

A connector gives its own words with `HandoffWording`. What moves the screen and the input (VNC, still pictures) stays in the connector.
