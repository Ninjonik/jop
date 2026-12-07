# Configurable route controls

In the board editor, right-click a shunt button (OCP or NOOCP) and choose
**Funkcia tlačidla → Posunové cesty / Vlakové cesty**. Save the layout and then
the game network template when the change should apply to future servers.
Existing buttons remain shunt controls unless explicitly changed.

A train-mode button terminates an entrance route at that button, including
intervening points, without requiring a platform continuation or a second
departure button. An entrance destination must be beyond its entry signal.
Starting an outbound route still requires an adjacent departure signal; a
button does not create a physical signal. Occupation, conflicting reservations,
switch locking and connected RPB/AH protection remain enforced.

PN cancellation from a predzvesť control resolves the unique entry signal
along its approach. It does not need a valid entrance route, a free track or
any departure button. Cancellation retains the PN counter. Missing/ambiguous
approach mappings give a PN-specific error.

Roblox station names are matched case-insensitively for occupation and switch
feedback, then stored under the authored station identity. Case-ambiguous
station definitions are rejected rather than updating an arbitrary station.

Verification: station tests plus `scripts/verify-chym-controls.ts <audit.json>`.
The latter accepts a read-only exported snapshot with `stations[0]`, clones it
into a temporary session, mocks hardware notifications and cleans up afterwards.
It never operates the original live junction.
