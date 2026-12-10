# Runtime sensor visibility

`ServerScriptService.JopSensorVisibility` hides the occupation volumes identified
by `JopBridge.HardwareDriver` under JOP-linked instances. It runs independently of
HTTP registration and handles newly added linked models/sensor parts. There is
one initial scan and event-driven updates, with no rendering/per-frame loop.

Only runtime Transparency and CastShadow change. Sensor dimensions, position,
CanTouch, CanQuery, CanCollide, links and occupation reports are preserved. Normal
Studio edit-mode appearance is restored when Play stops. Switch visual updates
cannot re-enable known detector volumes. ONE/TWO/THREE parts used as physical
switch rails retain their normal visible/collidable variant behaviour.

Install both the updated HardwareDriver and JopSensorVisibility script from the
bridge installer. They are also installed in the current Kameňansko Studio place;
Roblox publication remains a separate step from website deployment.

Play verification on 10 December 2026: all 473 recognized server detector parts
were invisible; all 217 loaded client detector parts were invisible. A real TWO
switch rail remained visible/collidable. An isolated invisible-volume overlap
test still detected the vehicle part with query/touch/collision flags preserved.
After stopping Play, all 21 Chým Occupancy parts retained their visible editor
appearance. Temporary verification objects were destroyed with the Play session.
