# What does a web call cost?

Sent bills a call by the minute and reports the price on the call record. The API has no rate card, so read the price of a few real calls before you estimate.

## What the documentation says

- A leg to a phone number costs money and runs for at most what the account's balance affords at the destination's per minute rate, capped at four hours.
- A leg between two app users, or into a room, has no such cap. The pages of the Sent documentation disagree about the price of these legs: the in-app calls guide and Sent's voice feature tour say they cost nothing, and the Voice SDK page says they are charged by the minute like every completed call. Read the price on the record.
- A call placed from the app is hung up when the balance is at or below zero (`insufficient_balance`) and while sending and calls are paused for a missing payment method.

## What happens in this app

| Route | Legs | Billed |
| --- | --- | --- |
| Customer to an agent in the browser | One app to app leg | Read the price on the record |
| Customer to the fallback phone | The browser leg and the phone leg | The phone leg by the minute at the destination's rate |
| Customer to a department with nobody online and no fallback | None: the callback answers busy | Nothing was connected |
| A call the callback declines | None | Nothing was connected |

## How to read it

`GET /v3/voice/calls` lists the calls of an account, and each record carries its status, duration and price. The offline mock returns a list in the same shape, with a simulated price, so a script that reads prices can be tried first.

## Estimating

Place a few real calls to the fallback phone, average the price per minute, and multiply by the minutes you expect. The live session of this repository measures the price per minute of its own calls and records it in the [testing record](testing-record.md).

## Controlling it

The app has no call length limit. To add one, hang the call up from the server with the Sent calls API after a number of seconds, or keep the fallback phone for departments where a person is always available. See [limitations](limitations.md).
