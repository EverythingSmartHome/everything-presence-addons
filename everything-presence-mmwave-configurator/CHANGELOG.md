## 2.2.12
Live Tracking shows Assumed Present and its countdown again on Everything Presence Lite and Pro, and the firmware check now works for devices that aren't assigned to a room.

Existing device mappings are fixed automatically, so there's no need to edit device files or re-sync entities.

* Show Assumed Present again in Live Tracking for Lite and Pro by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/484
* Find firmware services on demand so devices without a room can be checked by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/485

## Unreleased
* Firmware update check works for devices without a room or saved firmware services: the services are found and saved on demand, and the reason is shown next to Check for Updates when a check cannot start (#459)

## 2.2.11
Furniture and door sizes in the Room Designer now follow your metric/imperial setting: furniture in metres or feet, door widths in millimetres or inches.

Also in this release: unmapped polygon zone slots are now reported in re-sync and diagnostics, and the radar coverage fan has a centre tick to make alignment easier.

* Report unmapped polygon zone slots in re-sync and diagnostics by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/477
* Add a centre tick to the radar coverage fan for easier alignment by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/478
* Show furniture and door sizes in the selected units in the Room Designer by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/481

## 2.2.10
The Zone Configurator add-on now accepts connections through Home Assistant ingress only by default, preventing unauthenticated access from your local network.

**Upgrading:** If you previously opened the add-on directly using its network address, enable `direct_access` in the add-on configuration and restart it to restore that behaviour. Direct access has no login, so only enable it on a trusted network.

If you use a custom port, either enable `direct_access` or restore port `42069` to use ingress.

Standalone Docker installations and device firmware downloads are unaffected.

* Accept only ingress connections unless direct_access is on by @tomwilkie in https://github.com/EverythingSmartHome/everything-presence-addons/pull/474

## 2.2.9
* Lite shown twice in Zone Configurator, with backups, firmware check and re-sync failing by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/469

## 2.2.8
* Device list hangs after Home Assistant restart until add-on restarts by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/457
* Imperial units missing from device height and dashboard snap controls by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/465
* Room canvas labels, Planned marker and wall handles too large by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/467

## 2.2.7
* Discovery maps one zone's off-delay entity to every zone by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/446
* Renamed entities not matched on Lites with new-format ESPHome unique IDs by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/448
* Fix EPL ceiling mode and add entry slices by @despian in https://github.com/EverythingSmartHome/everything-presence-addons/pull/419
* Zone Configurator 2.2.5: duplicate devices, missing backups, failed firmware check and re-sync by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/451

## 2.2.6
* Investigate Zone Configurator failure to persist manual mappings after EPL entity renaming by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/420
* Investigate heatmap not showing in EP Configurator with EPL (#422) by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/424
* Create a debug mode for easier troubleshooting by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/426
* Investigate VERIFY_SSL not applied to all HA requests (everything-presence-addons#425) by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/427
* Add live device logs viewer by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/428
* Replace deprecated map and arch values in the app manifest by @tomwilkie in https://github.com/EverythingSmartHome/everything-presence-addons/pull/421
* Investigate Add Doors wall click not registering in Zone Configurator (everything-presence-addons#429) by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/430
* Feature request: Planning/Dummy devices by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/432
* Investigate polygon zone save reporting success when zones dropped (everything-presence-addons#431) by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/433
* Drag and drop circles on zones are huge when zoomed in by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/437
* Add support-gated EP1 Wi-Fi power switching by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/436

## 2.2.5
* Avoid eager entity prefix discovery during startup by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/371
* Use device mappings as the runtime source of truth by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/372
* Fix upside down mounting issue by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/374
* Fix rectangle zone labels rendering upside down when rotated by @rancur in https://github.com/EverythingSmartHome/everything-presence-addons/pull/388
* Persist the metric/imperial unit preference by @rancur in https://github.com/EverythingSmartHome/everything-presence-addons/pull/389
* Fixed bug where a reload on certain steps it would not load the page by @thibaultmol in https://github.com/EverythingSmartHome/everything-presence-addons/pull/391
* [BUG] - Walls deleted without save by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/392
* [FEATURE] Easy room shapes by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/393
* Feature Request: Delete Nodes by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/394
* Bug: undo deletes more things by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/395
* Bug: Cannot change rooms in the room builder by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/396
* v2 Feature Request: Lock walls, rooms, furniture, etc by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/397
* Feature Request: Ability to rotate floor plan by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/398
* Feature Request: Sliding doors by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/399
* Improve sliding door look by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/400
* [Feature] Automatic renaming of zone entites in HomeAssistant by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/401
* Bug: hitting delete when selecting furnature deletes a wall by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/402
* Bug: Wall nodes behind furniture by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/403
* Feature Request: Tool Tips by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/407
* Investigate EP1 zone editor access and invalid zone types by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/408
* Feature Request: Reduce Device Icon to Node by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/409
* Add "org.opencontainers.image.version" label to docker container by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/410
* Feature Request: Ability To Centre Room by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/411
* Add entry zones and Entry/Exit Detection settings for Everything Presence Pro by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/412

## 2.2.4
* Reduce startup load from device discovery by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/363
* Fix polygon zone editing failing after polygon only firmware updates by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/364
* Fix zone editor not working when room prefix is missing by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/369

## 2.2.3
* Fix: Reduce broad Home Assistant entity discovery devices by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/351
* Fix: Handle EPL 1.5.0 polygon migration more cleanly by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/357
* Fix: Use HA entity registry as the primary source for device discovery by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/358

## 2.2.2
* Improve websocket connections by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/345
* Fix assumed presence display status by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/346
* Fix labeling of EP Pro as EPL by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/347
* Add EP Pro settings by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/348

## 2.2.1
* Fix issue with room builder not loading by @EverythingSmartHome in #343

## 2.2.0

### What's Changed
* Update all user facing docs to use apps termionology by @timmo001 in #308
* Make Dockerfile build layer atomic to fix #306 by @EverythingSmartHome in #311
* Preserve zone timeouts when saving zones by @EverythingSmartHome in #312
* Avoid save button overlap in room builder by @EverythingSmartHome in #313
* Use native arm64 runners and build all arches on PR by @EverythingSmartHome in #315
* Fix door swing direction rendering by @EverythingSmartHome in #316
* Constrain live dashboard widget rail by @EverythingSmartHome in #317
* Fix room builder wall editor bubble by @EverythingSmartHome in #319
* Render custom furniture visuals by @EverythingSmartHome in #320
* Clamp room builder handle size by @EverythingSmartHome in #322
* Show configurator app version by @EverythingSmartHome in #323
* Clarify wall splitting in room builder by @EverythingSmartHome in #324
* Show imperial snap labels by @EverythingSmartHome in #326
* Format imperial wall lengths by @EverythingSmartHome in #327
* Handle upside-down EPL tracking by @EverythingSmartHome in #328
* Lazy subscribe to HA live state by @EverythingSmartHome in #329
* Publish major Docker tags by @EverythingSmartHome in #331
* Fix mobile details temperature unit fallback by @EverythingSmartHome in #332
* Align EPL assumed presence timeout range by @EverythingSmartHome in #333
* Respect selected wall delete context by @EverythingSmartHome in #335
* Use migration metadata for auto-prepare by @EverythingSmartHome in #337
* Handle polygon-only EPL after migration by @EverythingSmartHome in #338
* Back up polygon zones by @EverythingSmartHome in #340
* Bump version by @EverythingSmartHome in #339

## 2.1.0

### Ceiling Mount for EP Pro
A much requested feature for EP Pro was ceiling mount support. This would allow you to see a more accurate representation of field of view coverage in a room, and allow for drawing zones. The latter is a tricky one, since by rotating the sensor to aim at the floor, you lose the Y-axis, thus some of the tracking capabilities. 

If you go over to Room Builder > Settings > Device - you can now change the mount type to ceiling and set the installation height.

This will change the device icon to the ceiling mount, which can be used for orientating the device to get the best field of view for your room.

In this mode, zones will work in "Slices" where we can detect a target left and right of the sensor in a "slice" but not accurately say whether it's above or down because there is 2 axis only.

Zones will be automatically bound to the full width of the FoV since we can only detect in slices, but can be re-arranged, made narrower or wider.

### Mobile Redesign
A lot of feedback was around the zone configurator being unusable on mobile - and I totally agree, it was bad!

This release greatly improves the mobile layout and makes it easier to drag the canvas around, pinch to zoom, proper touch targets for resizing zones and making elements not covering other elements or the canvas.

It's not perfect yet but it's a huge improvement and more is coming!

### More UI
Many asked for resizable UI elements to improve drawing zones like changing the icon size of targets, font size, turning zone labels off - those are in the display settings now.

The settings page was also re-designed to keep things more clean and organised - was getting pretty cluttered and unusable on mobile.

Consistency of display options between pages was also lacking - fixed!

### What's Changed
* Improved Add-on Store Presentation, Instructions, and Docker Compose Experience! by @TheZackCodec in https://github.com/EverythingSmartHome/everything-presence-addons/pull/268
* Support HA_LONG_LIVED_TOKEN_FILE for standalone auth by @poulti in https://github.com/EverythingSmartHome/everything-presence-addons/pull/267
* Allow self-signed certificates by @jamesonuk in https://github.com/EverythingSmartHome/everything-presence-addons/pull/277
* Add ceiling mount placement and coverage overlays by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/285
* fix stale installation angle synchronization after applying rotation suggestion by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/286
* Fix stale room zone loading on dashboard room switch by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/287
* Add ceiling zone editing for EP Pro by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/290
* Add responsive canvas layout basics by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/291
* Add mobile layout for live dashboard by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/292
* Add mobile layout for zone editor by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/293
* Add mobile layout for room builder by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/294
* Improve mobile canvas touch interactions by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/295
* Improve mobile wizard layout by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/296
* Polish mobile canvas controls by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/297
* Improve settings mobile layout by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/298
* Organise settings sections by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/299
* Standardise mobile control labels by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/300
* Align desktop settings panels by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/301
* Polish mobile canvas toolbar layout by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/302
* Improve consistency of display options by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/303

## 2.0.12
## Features
* Feature: Room builder - Add mid-segment wall insert and wall snap angle toggle by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/256
* Feature: Firmware - Add guided firmware flow to firmware updates by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/259

## 2.0.11
### Breaking change
Slight breaking change for docker users, the default port has changed from 3000 to 42069. You may need to update your docker compose (see example in repo). This should avoid conflicting with other addons that use port 3000. Apologies for the change. Home Assistant add-on users should be unaffected.

* Fix: Change default  port to avoid conflicting with other add-ons by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/254

## 2.0.10
This release adds room management upgrades (rename/unlink), firmware/backup features, improved device mappings and discovery, plus multiple UI/zone‑editor fixes and a drag/auto‑zoom bug fix.

## Features

  - Feature: Rename rooms by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/226
  - Feature: Unlinking a device from a room by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/231
  - Feature: Add display option for enabling or disabling target tracking dots by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/232
  - Feature: Show target tracking during initial setup by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/235
  - Improve using entiity mappings over hardcoded entity names by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/242
  - Feature: Add firmware update option by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/243
  - Feature: Add backup and restore zones by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/246
  - Feature: Add services to device mapping by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/248
  - Feature: Allow configuring of add‑on app port by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/249

## Bugs

  - Fix room import to use proper API client (fixes #209) by @xenjke in https://github.com/EverythingSmartHome/everything-presence-addons/pull/225
  - Bug: Fix zone names not saving by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/227
  - Bug: Make UI consistent between polygon and rectangular zones by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/228
  - Bug: Fix issue where scrolling zone slots panel would scroll canvas by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/229
  - Bug: Fix issue where when in zone editor, you can't change rooms by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/230
  - Bug: Fix zones not being re‑sizeable when under target tracking dot or device icon by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/233
  - Bug: Fix EP Pro installation angle not working by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/236
  - Fix ESPHome service resolution for renamed devices by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/244
  - Bug: Fix Issue where dragging a room layout would auto zoom the page by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/250

## New Contributors

  - @xenjke made their first contribution in https://github.com/EverythingSmartHome/everything-presence-addons/pull/225

## 2.0.9
* Add support for Everything Presence Pro by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/222

## 2.0.8
* Fix standalone docker image by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/220
* Add docker-compose example by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/221

## 2.0.7
* Clarify installation steps in README.md by @gregschwartz in https://github.com/EverythingSmartHome/everything-presence-addons/pull/177
* Cleanup Javascript Repo Setup  by @ndom91 in https://github.com/EverythingSmartHome/everything-presence-addons/pull/119
* Show when entities are disabled during discovery by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/181
* Handle unavailable/unknown entity states consistently by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/182
* Fix issue with trigger distance overlay not enabling by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/183
* Improve displaying of installation angle and rotation angle in UI and live dashboard by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/184
* Add auto suggestion of installation angle when rotating UI by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/187
* Feature: Set default room by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/188
* Improve loading of rooms initially by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/189
* Fix issue where no devices would show up to be added by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/190
* Improve re-connecting of WS by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/194
* Support installing on arm by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/195
* Add more builds by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/199

## 2.0.6
This release adds quite a bit of work to discovering entities, which in turn resolves a lot of the UI issues like settings not showing up, missing sensors, tracking not updating real-time. Recommend re-syncing entities after by going to Settings > Re-Sync entities. Make sure that the auto discovered entities are matched correctly and change any that have not.

- Fix deleted zones not saving to device by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/149
- Fix regular zone saving as entry zones (Rectangular zone mode) by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/160
- Show Home Assistant area and firmware version during setup by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/161
- Store device version in device profile by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/162
- Improve entity discovery and matching by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/163
- Improve displaying of units of measurement by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/165
- Fix issue with re-appearing re-sync entities message constantly by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/166

## 2.0.5

- Fix zone deletion not working in Zone Editor by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Fix false "firmware update needed" warning for entry zones when in polygon mode by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Fix scrolling in furniture catalog causing canvas to zoom by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Improve furniture catalog UI - convert to modal popup with fixed height by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Fix room management always showing "0 zones configured" by [@EverythingSmartHome](https://github.com/EverythingSmartHome)

## 2.0.4
- Fix issue where zooming would get constantly reset by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Improve saving of zones by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Improve page load times by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Fix 502 errors on opening of live dashboard by [@EverythingSmartHome](https://github.com/EverythingSmartHome)

## 2.0.3
- Refactor to separate device entity mappings from room configs, making device mappings the single source of truth stored at the device level by [@EverythingSmartHome](https://github.com/EverythingSmartHome)

## 2.0.2

- Fix issue where entities were not correctly discovered during setup. by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Create UI flow during setup to correctly discover entities and allow user to re-map them by [@EverythingSmartHome](https://github.com/EverythingSmartHome)
- Create UI flow in settings to re-sync devices that have already been added by [@EverythingSmartHome](https://github.com/EverythingSmartHome)

## 2.0.0 - Complete Rewrite

Version 2.0 is a complete rewrite of the Zone Configurator with a new modern UI and significantly expanded functionality by [@EverythingSmartHome](https://github.com/EverythingSmartHome).

### Added
- **New UI** - Completely redesigned interface built with React and Tailwind CSS by @EverythingSmartHome
- **Polygon Zone Support** - Create custom-shaped zones beyond simple rectangles by @EverythingSmartHome
- **Entry Zone Support** - Define entry/exit zones for directional presence detection by @EverythingSmartHome
- **Assumed Presence Mode** - Configure assumed presence behavior for more reliable detection by @EverythingSmartHome
- **Recording** - Record and playback target tracking data for analysis by @EverythingSmartHome
- **Room Builder** - Design room layouts with walls, doors, and furniture for accurate zone placement by @EverythingSmartHome
- **Multi-device Support** - Manage multiple Everything Presence devices from a single interface by @EverythingSmartHome
- **Real-time Tracking** - Live visualization of detected targets with coordinate trails by @EverythingSmartHome
- **Heatmap Analytics** - Visualize presence patterns over time by @EverythingSmartHome
- **Environmental Monitoring** - View temperature, humidity, CO2, and illuminance data by @EverythingSmartHome
- **Dark Mode** - Full dark mode support with system auto-detection by @EverythingSmartHome
- **Import/Export** - Save and restore room configurations by @EverythingSmartHome

### Changed
- Backend rewritten in Node.js/TypeScript (previously Python/Flask) by @EverythingSmartHome
- Frontend rewritten in React/TypeScript (previously vanilla JavaScript) by @EverythingSmartHome
- Data storage location changed to `/config/everything-presence-zone-configurator/`

---

## Previous Releases (V1)

### 1.2.2
- Fix: Allow drawing zones at default coordinates without being flagged as existing. @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/86
- Feature: Add delete button to zone side tiles (shown in Edit Mode) to delete user/exclusion zones. @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/87
- Feature: Implement WebSockets for better performance by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/80
- Feature: Add settings menu to adjust non-zone settings from the UI by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/83
- Fix: Add sidebar icon by @LarsStegman in https://github.com/EverythingSmartHome/everything-presence-addons/pull/84

### 1.2.1
- Implement zone edit mode @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/77
- Fix zones being longer than max supported size @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/77
- Fix zones saving when outside max dimensions @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/77
- Fix exclusion zones not being deletable @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/77
- Fix zones being deleted if outside max width by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/77
- Improve mobile responsiveness by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/78

### 1.2.0
- Add second exclusion zone by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/68
- Add cleaner and more functional UI by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/73
- Add styling improvements, animations, tool-tip and improvements to zone displays by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/74
- Fix not being able to delete exclusion zones by @EverythingSmartHome in https://github.com/EverythingSmartHome/everything-presence-addons/pull/75

### 1.1.4
- Adds support for a second exclusion zone with firmware 1.3.0 of Everything Presence Lite [@EverythingSmartHome](https://github.com/EverythingSmartHome/everything-presence-addons/pull/68)

### 1.1.3
- Added the ability to display devices by their Friendly name to make device selection easier  [OliverHi](https://github.com/OliverHi)

### 1.1.2

- Added Zone Exports UI button & JavaScript to save current zones in map to a JSON file to allow for re-import or backups [@ilikestohack](https://github.com/ilikestohack)
- Added Zone Imports UI button & JavaScript to import the previously saved JSON files [@ilikestohack](https://github.com/ilikestohack)
- Added Zone Reset UI button & JavaScript to reset user zones in current view [@ilikestohack](https://github.com/ilikestohack)
- Fixed issue where right clicking and canceling a deletion would add a new zone by ignoring right clicks in mouse down event - Fixes [#18](https://github.com/EverythingSmartHome/everything-presence-addons/issues/18) [@ilikestohack](https://github.com/ilikestohack)
- Fixed issues where when dragging an item it would break due to the zoneType being pulled as null because you were dragging over the area outside of the zone (Could not get the zone), now there is a type variable that is updated only when the dragging is started [@ilikestohack](https://github.com/ilikestohack)
- Added a button to convert the HA Zones to User Zones that can be saved/repositioned - Fixes [#27](https://github.com/EverythingSmartHome/everything-presence-addons/issues/27) [@ilikestohack](https://github.com/ilikestohack)
- Made sure that when converting HA Zones to User Zones any zone at origin (all 0 coordinates) were ignored so the zone could be added [@ilikestohack](https://github.com/ilikestohack)
- Added this backdated changelog - Fixes [#35](https://github.com/EverythingSmartHome/everything-presence-addons/issues/35) [@ilikestohack](https://github.com/ilikestohack)
- Bumped version to 1.1.2 [@ilikestohack](https://github.com/ilikestohack)

[Github Compare](https://github.com/EverythingSmartHome/everything-presence-addons/compare/1.1.1...1.1.2)

### 1.1.1

- Add support for inches and other units of measurement by [@akarras](https://github.com/akarras) in [#23](https://github.com/EverythingSmartHome/everything-presence-addons/issues/23)
- Implement better searching of entity names [@pugson](https://github.com/pugson) in [#16](https://github.com/EverythingSmartHome/everything-presence-addons/issues/16)
- New Feature: Added Persistence Tracking by [@francismiles1](https://github.com/francismiles1) in [#32](https://github.com/EverythingSmartHome/everything-presence-addons/issues/32)
- Update styles.css - Persistence Button Support by [@francismiles1](https://github.com/francismiles1) in [#33](https://github.com/EverythingSmartHome/everything-presence-addons/issues/33)

[Github Compare](https://github.com/EverythingSmartHome/everything-presence-addons/compare/1.1.0...1.1.1)

### 1.1.0

The main highlight for this release is the addition of Occupancy Masks! Occupancy masks allow you to define a zone to exclude from detecting motion in, for example if you have a fan and you want to exclude it from triggering the sensor.

Make sure the Everything Presence Lite is update to version 1.2.0 or greater.

- Add support for exclusion zones by [@EverythingSmartHome](https://github.com/EverythingSmartHome) in [#9](https://github.com/EverythingSmartHome/everything-presence-addons/issues/9)
- Bump version to 1.1.0 by [@EverythingSmartHome](https://github.com/EverythingSmartHome) in [#10](https://github.com/EverythingSmartHome/everything-presence-addons/issues/10)

[Github Compare](https://github.com/EverythingSmartHome/everything-presence-addons/compare/1.0.3...1.1.0)

### 1.0.3

- Implement Installation Angle by [@MenesesPT](https://github.com/MenesesPT) in [#2](https://github.com/EverythingSmartHome/everything-presence-addons/issues/2)
- Add docker build action by [@EverythingSmartHome](https://github.com/EverythingSmartHome) in [#6](https://github.com/EverythingSmartHome/everything-presence-addons/issues/6)
- Bump version to 1.0.3 by [@EverythingSmartHome](https://github.com/EverythingSmartHome) in [#7](https://github.com/EverythingSmartHome/everything-presence-addons/issues/7)

[Github Compare](https://github.com/EverythingSmartHome/everything-presence-addons/compare/v1.0.2...1.0.3)

### 1.0.2

- Add standalone docker compatibility by [@EverythingSmartHome](https://github.com/EverythingSmartHome) in [#4](https://github.com/EverythingSmartHome/everything-presence-addons/issues/4)
- Bump version to 1.0.2 by [@EverythingSmartHome](https://github.com/EverythingSmartHome) in [#5](https://github.com/EverythingSmartHome/everything-presence-addons/issues/5)

[Github Commit Log](https://github.com/EverythingSmartHome/everything-presence-addons/commits/v1.0.2)
