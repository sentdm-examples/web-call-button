# How do I let an agent answer a web call in the browser?

Register the agent's browser with a token bound to the department's number, keep the server informed that the agent is there, and have the customer's page dial the agent's identity, which the callback confirms with `connectToUser`. The agent's page then raises `incomingCall`, and the agent accepts or declines it.

## The agent side

[`components/AgentDesk.tsx`](../components/AgentDesk.tsx) is the desk. Go online runs `register()` from a click. The token comes from the same route as a customer's, but the server takes the department from the agent's own profile and builds the identity `a-<user>`. While the client is registered, the desk posts a heartbeat to `/api/presence` every eight seconds. Go offline unregisters and sends a `DELETE`.

```tsx
const invite = useIncomingCall();
// ...
const call = await invite.accept();
```

`accept()` opens the microphone, so the browser asks for permission there if it has not already. A refusal rejects with `MediaPermissionError` and the invite stays pending, so the agent can try again.

## The server side

[`src/presence.ts`](../src/presence.ts) lists agents by department. An agent counts as online for 25 seconds after the last heartbeat. When a call needs an agent, `Presence.pick` takes the one who was rung longest ago, so calls spread across the agents of a department. An agent who was never rung has waited since going online, so agents who were never rung are taken in the order they came online, and by user id only when they came online together. A closed tab drops out of the list after the time to live.

## What the agent sees

An incoming call shows an Answer and a Decline button in an alert region. During the call the desk shows a timer, Mute and Hang up. Below, the desk lists the last routing decisions of its department: which went to an agent, which to the fallback phone, which were turned away. The list holds no phone number and no name.

## Good to know

- The presence list is in the memory of one server process unless `DATABASE_URL` is set. With several instances, or on Vercel, set it so that an agent's heartbeat is seen by every instance.
- A browser tab that is registered but not open on the desk page does not send heartbeats, so the callback does not ring it.
- An agent whose browser is registered but gone (a lost network) is still listed until the time to live ends, so a call in that window can fail to reach anyone. The short time to live keeps the window small.
