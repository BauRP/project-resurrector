# ARCHITECTURE.md — MULTI-CAM POV | Карта разработки

## БЫСТРЫЙ СТАРТ (редакция 2026-12-03, после пакета 123)
Этот раздел — навигатор к существующему коду и подробным контрактам, а не новое ТЗ. AGENTS2.md — единственный действующий регламент работы, PROGRESS.md — актуальные SHA/CI/проценты/очередь. **Пункт №6. Чтение ARCHITECTURE.md:** читать только описание той части приложения, над которой предстоит работать. После определения задачи по актуальной сводке PROGRESS (№5) открыть только соответствующую строку карты и необходимый раздел/прямой контракт. Уже известные неизменные контракты использовать повторно; не перечитывать всю карту или историю. Правила AGENTS2 (№3) при неизменной версии использовать из надёжного известного контекста без повторного чтения всего документа. Полный прежний текст сохранён ниже границы архива. Если старый статус противоречит актуальному, руководствоваться PROGRESS; технические контракты уточнять по последним релевантным изменениям и реальному коду.

### Карта модулей (куда идти для текущего пакета)
| Задача | Основные исходники | Ключевой контракт / где искать детали |
|---|---|---|
| Планшеты/раскладушки, окно и навигация | src/lib/display-topology.ts, tablet-layout.ts, native-preview-placement.ts; DisplayTopologyPlugin.java; src/components/multicam/MulticamApp.tsx, CameraTab.tsx, NativeRecordingPanel.tsx, SettingsTab.tsx, EditorPro.tsx, src/styles.css | Один WindowManager/VisualViewport, измеренное пересечение окна, safe areas, fold-приоритет, без ложных OEM-режимов; §3 UI, §7 Layout, пакеты 119–122, docs/ANDROID_TABLET_SUPPORT.md |
| Состояние редактора/поворот/пропорции | fold-ui-recovery.ts, fold-scroll-position.ts, native-preview-epoch.ts, camera-controller.ts, EditorPro.tsx | Сохранять playhead, выбранный клип, настройки и запись при resize; пропорциональный cover/focus, не перезапускать здоровый поток; пакеты 113–123 |
| Камера, запись, восстановление | CameraTab.tsx, NativeRecordingPanel.tsx, camera-controller.ts, recording-finalization.ts, clip-persistence.ts; NativeCaptureService.java, NativeCapturePlugin.java | Единственный владелец сенсора, согласие, отмена, финализация, сохранность, безопасный foreground recovery; §2.6, §4.6–4.7, пакеты 114–118 |
| Диагностика и паспорт | CameraDiagnostics.tsx, camera-passport.ts, native-mode-selection.ts, initial-audit-coverage.ts, initial-audit-recording-evidence.ts; CameraAuditService.java, MultiCamNativePlugin.java | Декларация≠наблюдение≠запись≠декодирование≠экспорт; точный captureId, сохранённый файл, безопасное возобновление, не повторять подтверждённое; раздел «Первоначальная диагностика камер», связанные исторические пакеты |
| Редактор, звук, экспорт | EditorPro.tsx, EditorTab.tsx, editor-sequential-render.ts, editor-sequential-audio.ts, editor-reverse-video.ts, editor-native-audio.ts; EditorAudioDecodePlugin.java | Общие production-рендереры/декодеры, ограниченные буферы, сохранность исходников, корректная отмена, синхронизация; §3.5, §4.7, пакеты 90–103 |
| Соединения, состояние, хранилище | src/lib/mesh.ts, useMesh.ts, multicam-store.tsx; ConnectModal.tsx | Локальная запись и команды peers не равны видеостриму или покадровой синхронизации; §4.2–4.4, §4.7 |
| Сборка и совместимость | package.json, bun.lock, tsconfig.json, vitest.config.ts, vite.capacitor.config.ts, capacitor.config.ts, android/app/build.gradle, .github/workflows/android_build.yml | Bun 1.4.4, Java 21 в CI, strict TS, Android9/WebView69, Capacitor, APK/AAB; §5, AGENTS2. Не править generated/секреты, не ослаблять gates. |

Короткие имена TS/TSX в таблице относятся к src/lib или src/components/multicam согласно типу модуля; Java — android/app/src/main/java/app/lovable/multicampov/. Проверять конкретный путь по дереву, не выдумывать новый файл. Подробные карты старых C/F требований также сохранены в AGENTS2 (исторические §4–5) и PROGRESS (§6).

### Направление №7 — ChatGPT Codex (карта работ, не доказательство реализации)
Источник и критерии закрытия: PROGRESS, Cdx-01–13, отчёт APK №2095. Начинать с фактического контракта сохранности, не переписывать подсистемы. Указанные пути — входы для адресного чтения, а не подтверждение наличия/работоспособности новых механизмов.

| ID | Область | Вход в существующий код |
|---|---|---|
| Cdx-01 | Потеря сохранённого видео | CameraTab.tsx; recording-chunk-spool.ts; clip-persistence.ts |
| Cdx-02 | Двойная запись | dual-live-recording.ts; DualCameraPreview.tsx; clip-persistence.ts |
| Cdx-03 | Повреждение экспорта с обработкой | editor-webm-render.ts; EditorPro.tsx; editor-sequential-render.ts; editor-sequential-audio.ts |
| Cdx-04 | Несовместимые подписи обновлений тестового APK | android_build.yml; android/app/build.gradle; scripts/verify-android-test-apk.mjs |
| Cdx-05 | Аппаратное ускорение | SettingsTab.tsx; реальные движки рендера/кодировщика |
| Cdx-06 | Измерение скорости сети | SettingsNetworkContent.tsx; mesh.ts |
| Cdx-07 | Общий эквалайзер | EditorTab.tsx; EditorPro.tsx; editor-sequential-audio.ts |
| Cdx-08 | Де-эссер | EditorTab.tsx; действующий аудиодвижок |
| Cdx-09 | Автоусиление | EditorTab.tsx; действующий аудиодвижок |
| Cdx-10 | Шумоподавление | EditorTab.tsx; действующий аудиодвижок |
| Cdx-11 | Хромакей | EditorTab.tsx; EditorPro.tsx; действующий видеорендер |
| Cdx-12 | Настоящие автосубтитры | EditorPro.tsx; существующий механизм титров |
| Cdx-13 | Политика конфиденциальности | SettingsPrivacyDialog.tsx; реальные разрешения, хранилища и сеть |

Сохранение: временный spool и долговечные оригиналы разделены; после публикации клипа очистка не должна инвалидировать байты; два потока имеют самостоятельные идентификаторы/результаты. Экспорт: подтверждать декодирование, временную шкалу, число кадров и синхронизацию, а не только наличие файла. Эффекты: существующие контролы должны иметь реальную цепочку обработки предпросмотра/экспорта, без ложной имитации; внешние сервисы и новые разрешения согласовывать отдельно. Тестовая подпись: воспроизводимая защищённая идентичность будущих сборок, не официальный ключ; различающиеся старые сертификаты нельзя заменить задним числом. Политика: только фактические свойства приложения, неизвестные сведения не выдумывать. Нативная и браузерная доказательная база раздельны. Пакет 213 меняет только очередь и карту; технические изменения ещё не внесены.

### Пакет 214 — independent recording storage lifetime (Cdx-01/02)
The OPFS spool cannot publish a Blob referring to its disposable source file. Read real bytes in 4 MiB bounded blocks, independent small-prefix Blob or browser-owned IDB pieces for long prefixes; preserve source and staged data on uncertain errors. Validate complete indexed materialization, save atomically, clean only committed spools, then reopen and compare sampled bytes (dual independently). Single recorder remains saving until decoded first frame; decoder failure is an error. Real Chromium regression uses independent encoded test streams, OPFS/IDB, hashes after reload, video/audio decode. No fixture shipped in the APK. CI pending.

### Пакет 212 — editor monitor and timeline independent pin coordinates
The regular editor uses the real app-scroll-editor vertical scrollport; no intermediate overflow clip intercepts sticky. Monitor and timeline retain identical normal-flow boxes in both pin states. On activation capture the current viewport coordinate and measure panel/viewport dimensions with the existing coalesced observer; top and bottom sticky insets retain position during scrolling both ways, without per-scroll React state, remounting or moving media. Clamp only for real viewport bounds/non-overlap; preserve compact/fold safety and temporarily suspend a pin that cannot fit. Existing end padding lies inside the sticky boundary. Editor header remains above scrolling content with a solid background; horizontal timeline scroll and saved project pins remain unchanged. Browser regression covers all four combinations, scroll extremes and mid-scroll pin/unpin. CI pending.

### Пакет 211 — Android SDK 37 signer-output compatibility
Real #2092 apksigner 37.0.0 verified the V2 signature and printed "V2 Signer: certificate SHA-256 digest", not the legacy "Signer #1" label. The debug verifier now supports both labels and scheme-specific records, requires exactly one reported signer, matches every recognized certificate digest to Gradle's fingerprint and rejects duplicates, unknown certificate rows and wrong indices. Real report/signature/badging evidence captured in a regression fixture; 24/24 self-tests pass. Actual cryptographic apksigner invocation and publishing gates remain mandatory.

### Пакет 210 — verified debug signer and explicit APK delivery failures
The debug assemble records the actual Gradle :app:signingReport; the verifier compares the unique debug variant SHA-256 fingerprint to the cryptographically verified single APK signer, normalizes case/colons, and checks app ID/version/minSdk/launcher. Select a real executable SDK apksigner and aapt/aapt2 pair (follow symlinks); tee tool output and report explicit failure messages. Release asset must be uploaded with exact size and digest; if digest is absent, re-download and compare bytes. Existing unsigned-official-release gate, artifact-first delivery, exact tag and no-overwrite rules remain. Fixture tests reject wrong identity, multiple/wrong signer and malformed metadata; CI pending.

### Пакет 209 — separate test APK delivery while release signing is deferred
When all four permanent signing secrets are absent, compile and structurally check the official APK/AAB but never upload them. Then build a separate Android debug APK with the same app ID and run-number version, verify ZIP, single actual debug keystore signer, package/version/minSdk/launcher, and upload only that file. Publish as a distinct non-latest GitHub prerelease test-apk-N; confirm exact tag commit and asset SHA256/size, never overwrite. Actions ZIP remains available if direct release publishing fails. Partial/invalid keys, signature mismatch, build/check/upload errors remain failures. The permanent signed official release path remains gated and unchanged in meaning; no new permanent key, no unsigned release, no production app changes. Test certificates may differ across runners; no update compatibility promised. CI pending.

### Неприкосновенные архитектурные границы
- Не переписывать NativeCaptureService, CameraTab, NativeRecordingPanel, EditorPro или styles целиком ради скорости. Использовать существующий общий механизм, исправлять первопричину. Не менять UI, форматы, API, данные, ресурсы или произвольные лимиты без исходного требования.
- Общая геометрия для Б; точная реальная цепочка для А; существующие декодеры/рендереры для В. Не создавать параллельные подсистемы. Main не менять; действует одно направление №7 (ChatGPT Codex, решение владельца 16.12.2026); №2 завершено и остаётся в истории; завершённый C заморожен кроме реальной зависимости/дефекта. Независимые задачи раньше очереди только при необходимости.
- Не допускать скрытой съёмки, конкурирующих владельцев сенсора, ложного доказательства, потери исходных файлов, неограниченной памяти, поломки отмены, старых асинхронных ответов поверх новых. Программное доказательство не равно физическому устройству; подпись и аппаратная приёмка отдельно.

### Минимальная проверка затронутых контрактов
Действующие правила AGENTS2 по минимальным проверкам, сборке и статусу CI обязательны. Переиспользовать существующие тесты. Сейчас — минимальные необходимые проверки критических изменений (запись/файлы/согласие/безопасность/зависания/контракты и доказательство исходного критерия); дополнительные некритические UI/сценарии и расширенная нагрузка — финальный блок Г с записью в PROGRESS. Не удалять существующие проверки. Перед push проверить типы/импорты/синтаксис и связанные фикстуры, быстрый strict TS при доступной среде, целевой тест по необходимости. Недоступное — NOT RUN. Повторять только необходимые проверки затронутого кода после изменений/исправлений. Полный существующий CI один раз на законченный пакет; не дублировать сборки неизменного кода и предварительные прогоны, все обязательные gates сохранять. Не менять workflow без указания владельца; 15.12.2026 разрешено сокращение регулярной emulator matrix до одного профиля без удаления сценариев. Статус неизвестной CI проверить один раз перед завершением; PENDING — один раз в следующем цикле по кодовому SHA. Пока CI идёт, выполнять другую доступную независимую работу в текущем запросе, полностью исключить пассивное ожидание и polling; новых push поверх красной/неподтверждённой базы не делать. Не исследовать ту же ошибку повторно без новых данных; недоступное решение зафиксировать и перейти к независимой задаче. Атомарное сохранение кода и актуальной точки; этот файл обновлять только при реальном изменении технического устройства или контракта, не копировать сюда весь журнал. Обычные вопросы без фактических изменений не требуют коммита.

### Пакет 124 — адаптивная доступность камеры, редактора и настроек
CameraTab settings remains a non-modal region (no background masking or camera ownership change); opening focuses close, explicit close/Escape restores trigger, fold geometry alone does not refocus. HUD/tool toggles expose expanded/pressed state and teleprompter controls expose names. EditorPro links tab/panel via useId, labels selected controls and keeps original selection/project state. Scoped fold/tablet CSS wraps settings rows and tool categories, uses flexible transition grid and 44px tool targets; no changes to intentional timeline scrolling or capture/encoder. Existing editor runtime test extends selected tab/panel name/ID checks; CI PENDING, local NOT RUN. T-01 confirmed programmatically on prior #2002 (unlocked manifest plus actual resize adapter rotation test); physical acceptance separate.

### Пакет 125 — устойчивый к порядку атрибутов compositor regression test
CI #2003 failed only the prior source-string assertion requiring adjacent role/initial attributes after package 124 added accessible id/aria-labelledby. Match the actual panel opening tag and assert the original native animation guard plus animate/exit/duration; preserve all old functional and no-height-animation assertions. No runtime, CI or accessibility contract change. Local NOT RUN, corrective CI PENDING.

### Пакет 126 — сохранность незавершённого монтажа и metering
Editor project snapshot now retains validated uncommitted crop (unique surviving video item, bounded normalized coordinates) and transition category. No changes to original media or committed crop until Apply. A resized/moved preview cancels the obsolete pointer basis and retains the last valid draft. Failed storage writes retain the newest sanitized in-memory snapshot and dirty state for retry. JPEG object-contain metering rejects non-finite derived geometry and stops bubbling to the direct-preview parent; one tap produces at most one request. Native TextureView aspect contract remains separate. CI #2004 confirmed base, 126 PENDING, local NOT RUN.

### Пакет 127 — native direct preview proportional cover
NativeCaptureService reports the real chosen SurfaceTexture buffer to NativeCapturePlugin. UI thread validates current texture/owner and uses DirectPreviewGeometry for centered cover transform and inverse touch mapping; resize recomputes geometry without modifying capture size or recording. JPEG and WebView preview retain their existing proportional paths. The DOM placeholder does not meter in place of an absent native surface. Host JVM test executes the production geometry; physical orientation and OEM presentation are separate. CI PENDING, local NOT RUN.

### Пакет 128 — круглая безопасная область
DisplayTopologyPlugin reports actual Configuration.isScreenRound; no model or square-window inference. roundDisplaySafeBounds uses measured DecorView-relative WebView bounds, conservatively inscribed square and pixel rounding; explicit separating folds retain priority. Existing adapter publishes and clears round-only shell geometry, compact scroll and controls via CSS, no extra observer or recorder restart. Runtime adapter test exercises native callback round→flat→round and cleanup. T-07 verified programmatically by CI #2006; physical OEM shape/orientation acceptance separate. New CI PENDING.

### Пакет 129 — адаптация к системному крупному шрифту
DisplayTopologyPlugin reports native fontScale and includes it and screenRound in the window fingerprint; the existing adapter marks largeText for valid scale >=1.25 without applying extra text zoom. Conditional reflow and accessible targets in header/nav/camera HUD/dock/settings/editor tools; named color/camera sliders, color labels wrap. Invalid/normal reports and disposal clear the marker, old revisions ignored. Runtime adapter scenario retains camera node and input through scale changes. CI #2007 confirms prior round geometry; package 129 PENDING. No physical-device claim.

### Пакет 130 — доступный crop и сохранность геометрии
EditorPro exposes normalized crop width/height/x/y range controls bound to the existing draft, with clamped bounds and reset; only Apply modifies the clip crop. Native range controls have accessible names/value and 44px height; camera and editor sliders receive explicit names. Recovery rejects non-renderable committed crop geometry without discarding the clip or original media, preserves valid legacy crops. Actual EditorPro remount/Apply test plus sanitizer regression, CI pending. F-23 confirmed programmatically on #2008.

### Пакет 131 — bitrate evidence и размещение точной обрезки
NativeCaptureService persists configuredVideoBitrate separately from optional MP4 first-video-track KEY_BIT_RATE; new attempts reset both and crash recovery never certifies track metadata. Existing history retains numeric fields. nativeBitrateEvidence derives only a finalized inspected file's whole-container average from bytes/duration, labels it separately from encoder configuration and optional header, and exports only anonymous values. Unknown OEM codec metadata is not explicit rejection. No change to bitrate target, codec, consent or recording limits. Landscape editor crop gets a dedicated grid row when active. F-07 confirmed programmatically on #2009; CI 131 pending.

### Пакет 132 — доступная активация инструментов и справки
Camera tool long press uses one standard click activation path for keyboard/TalkBack/tap; long press suppresses the following pointer click, cancellation/unmount clears the timer. LongPressLabel can open help without holding. Help and ProTip dialogs share existing accessible-dialog focus/mask/Escape behavior; adaptive safe pane CSS and scrollable cards, 44px help targets. Camera accordion trigger and help are siblings, not nested buttons. Editor tool tabs support arrow/Home/End focus navigation. Runtime tests cover these paths. F-33 confirmed programmatically on #2010; CI 132 pending.

### Пакет 133 — compact controls и viewport-relative help portals
Both dialog effects explicitly return undefined when inactive (strict TS7030 correction). ProTip and HelpOverlay are body portals using --help-safe-* measured in absolute CSS viewport coordinates, not the shell-local fold offsets. Current safe control pane or visible window supplies the bounds; compactControls activates from actual width <360 or height <=280 including narrow fold panes in a wide window. Reflow/scroll/44px targets only; no capture lifecycle or timeline mechanism changes. Existing adapter runtime scenarios exercise pane handoff and round/flat cleanup. CI #2011 tests PASS but TS FAIL, corrective/new CI PENDING.

### Пакет 134 — client-only help portals and compact control bounds
HelpOverlay and ProTipPopover defer createPortal until the first actual open client effect (initial state false on both server and client); presence of document alone does not prove client rendering. portalReady remains true after first opening for exit animations. Focus containment effect depends on ready + open/tipKey, preserving background masking, Escape and focus restoration; no server portal or closed-startup allocation. Existing camera SSR regression retained, with added initially-open SSR case and on-demand ProTip focus roundtrip. Compact measured panes include 44px help triggers, bounded selects and wrapping Settings/color labels without changing capture or timeline geometry. #2012 failed only SSR test; new CI PENDING.

### Пакет 135 — measured tablet rail and compact pairing
On Camera, actual landscape rail width and measured camera height drive compactControls even in a wide window; body help bounds remain viewport-relative and tab changes restore ordinary viewport-based compact classification. The no-hinge branch uses the same compact fallback, while real fold panes retain their measured priority. Compact pairing and camera rows wrap long controls, session IDs and paste actions; existing connection protocol is unchanged. Production adapter scenarios cover 260px rail, Settings handoff, real cover window and two exposed sections with the third outside WebView before full tri-fold; no synthetic OEM support or capture restart. #2013 SUCCESS, new CI PENDING.

### Пакет 136 — fold recording checkpoint accounting
NativeCaptureService explicitly counts uncheckable actual posture/geometry changes (duplicate/backward time, exhausted journal, missing timing) as omitted, without restarting the encoder. After finalization, posture changes plus geometry-only changes minus paused posture changes must equal attempted MP4 fold probes plus skipped and omitted positions; inconsistent results are saved_interrupted, not discarded. Native recorded mode evidence validates the same explicit counters including possible observation totals; legacy missing counters are not fabricated. Existing bounded eight-point audit and frame/audio sampling remain. #2014 SUCCESS, F-12/13 confirmed for measured active-window logic, physical acceptance separate. New CI PENDING.

### Пакет 137 — fold accounting regression contracts
#2015 failed two obsolete source-string assertions, not the executable passport tests. Preserve the stricter omitted branch for every uncheckable timestamp. Scoped source contracts now require the append-versus-omission branch in both posture and geometry handling and the final incomplete classification. Native finalization also rejects negative checkpoint counters or changes exceeding actual observations, in alignment with the passport. No camera lifecycle or build configuration changes. Exact source checks PASS, full CI PENDING.

### Пакет 138 — accessible capture mode and measured compact controls
CameraTab uses controlled CaptureKindSelector (native click, one tab stop, arrows/Home/End, recording/interval lock retained) and accurate photo shutter label. The shared accessible-dialog observer handles in-place hidden/disabled focus targets, remasking only on structural changes. Compact HUD wraps and scrolls vertically, controls keep bounded widths, measured landscape rail retains its usable height, narrow nav labels wrap. No change to capture lifecycle, media formats, intentional timeline scrolling or permissions. #2016 SUCCESS confirms F-05 software evidence; new CI PENDING.

### Пакет 139 — ultra-narrow measured dock and capture identity conflicts
The display adapter marks stackedCaptureControls only for actual pane widths below 220 CSS px, clears it on wider/invalid/disposed topology, and retains the existing camera node. Compact dock uses a top-reachable scroll origin with auto margins and stacks the three control groups in ultra-narrow panes, without changing capture, navigation or timeline state. Shared initial-audit capture identity rejects conflicting saved/saved_interrupted terminal rows and contradictory explicit fold/MP4/sensor evidence for the same ID, not independent attempts; no media deleted or new capture initiated. #2017 SUCCESS confirms F-16/F-24 software coverage, new CI PENDING.

### Пакет 140 — browser geometry and exact audio end
Ultra-narrow measured header wraps its existing actions; Settings bounds long rows and theme targets. The existing Android CI runs a headless Chrome CDP smoke test against the built Capacitor SPA before sync, using no new app dependency: narrow cover dock/nav, enlarged tablet Settings and editor tab geometry. Native adapter tests remain separate; this does not assert physical Android compatibility. Diagnostic capture ID conflict logic rejects explicit malformed versioned inspection values, without invalidating unrelated IDs. Streaming audio EOF requires both actual source and timeline to reach the chosen trim within timeline-relative tolerance, across the existing speed range. No format, limit or source media changes. #2018 SUCCESS, new CI PENDING.

### Пакет 141 — durable diagnostic chronology and complete soundtrack trim
#2019 SUCCESS confirms software F-27/T-17 (built browser geometry with existing native adapter coverage); C/F/T indices complete, hardware acceptance separate. Diagnostic re-import of the same verified original keeps the earliest checkedAt and strongest sampled evidence, rejects different media identity and validates stored diagnostic ownership. Diagnostic export requires actual decoded duration within 0.25s of the planned trim, and re-sampling cannot certify a substantially changed duration. Sequential streaming soundtracks distinguish intermediate cuts from the last cut; actual source must reach its trim within the existing 0.12s timeline-relative end tolerance even before the ended event. No new limits, format or source media deletion. New CI PENDING.

### Пакет 142 — consistent diagnostic duration and exact final file
One shared short diagnostic export duration contract protects render, historical sampled coverage, completion, linked recheck and full-decode selection; invalid historical outputs do not complete the chain and the retained source may be rendered again. Durable journal selection accepts a complete compatible row behind a partial archive row, rejects conflicting IDs and compares final native status bytes before advancing; stale acknowledgements cannot overwrite the new status. Simple/sequential source EOF keeps the existing 120ms source tolerance and caps it at 120ms output time at slow speeds. No new recording, storage format, workload limit or deletion. #2020 SUCCESS, new CI PENDING.

### Пакет 143 — declared modes versus actual recorder and embedded PCM
The shared nativeRecorderModeAllowed mirrors the existing Java start bounds; the camera catalogue still retains declared sensor modes, but pre-start validation and diagnostic next selection cannot issue a known-invalid recording. UI explains declaration-only status without hiding entries or reducing the coverage denominator. The saved continuation compares final bytes. Windowed audio preparation can send a bounded MP4/WebM original with explicit allowVideo to the private Android decoder: exactly one video track and one audio track, no video codec opened, stricter embedded audio origin alignment (25ms), existing limits/foreground/resource/cancellation guards. Audio-only decoding remains unchanged. #2021 SUCCESS, new CI PENDING; native recorder bounds not expanded.

### Пакет 144 — bounded on-demand PCM and independent frame count
WindowedWavSource now retains a ready WAV entry or deferred native PCM resolver. Only an intersecting output block opens a native audio lease; a shared three-entry LRU releases the least recently used private PCM file before opening another, retains adjacent source windows, and leaves the existing lease cancellation and memory limits intact. No source deletion or output format change. Full MP4 decoder evidence agrees with an independently completed MP4 timeline sample count when present; inconsistent durable timeline fields invalidate the exact capture identity, not unrelated recordings. Original camera discovery specification §10 and §20.3.1 recovered from Library; no new requirements invented. #2022 SUCCESS, new CI PENDING.

### Пакет 145 — strict mock repair and capture-wide timeline reconciliation
#2023 stopped at strict TypeScript TS2322 in the new long-audio regression, not at a production runtime failure. Validate mock read offsets and size before building its reply; strict settings unchanged. Full decoder coverage checks every versioned finalized row of the same capture ID for an independently completed timeline count. A partial legacy archive row cannot bypass a known complete count in another journal row. Tests cover archive/recent order and same-journal duplicates. No native limits, media formats or UI changes. New CI PENDING.

### Пакет 146 — exact cut boundaries and immutable output evidence
Simple/sequential render seeks every positive trim start and verifies actual source position within 20ms source/output time. Independent layer EOF checks require each source to reach its own trim end, not just similar playback clocks; the PCM clock is also checked at finalization. Both layers pause at final completion. Diagnostic export identity includes the measured duration alongside file ID, dimensions, size and timestamp, so conflicting same-file rows cannot certify sampling, full decode or Downloads. #2024 SUCCESS, new CI PENDING; no new format or limit.

### Пакет 147 — large 2K source routing and short WebM recovery
EditorPro checks decoded dimensions of distinct overlapping originals only when normal 2K rendering would otherwise be selected; a source above Full HD routes to the existing bounded window plan with 2K source pixel cap, 48MiB frame budget and 20s/30fps limit. Existing continuous Full HD source overlap is not rerouted. Diagnostic sampled playback handles .4s trimmed exports and tries a bounded seek for Infinity-duration WebM, accepting only finite decoder metadata, then distinct seek positions. Pipeline completion uses exact output identity conflicts consistently with coverage. #2025 SUCCESS; new CI PENDING.

### Пакет 148 — verified silent video and native embedded audio fallback
Native EditorAudioDecode reports a separate noAudio result only for an inspected single video track with positive duration and an actual sample, no audio track, and explicit allowVideo. It releases the private input/output on that branch; JS validates exact duration tolerance and rejects contradictory PCM metadata. Deferred window audio caches confirmed silent sources, never substitutes silence for decode failure. Short video WebAudio failures can use the same bounded native PCM fallback and copy only selected ranges or skip a verified silent source. Standalone audio decode failure remains an error; no workload limits raised. Diagnostic export re-read checks stored mode and VP8 profile before certifying bytes. #2026 SUCCESS, new CI PENDING.

### Пакет 149 — aggregate PCM planning and consistent diagnostic continuation
The windowed preparation stage estimates full decode PCM of each pending original plus unique reverse/tempo allocations. When the combined estimate exceeds the existing 24 MiB budget, eligible compressed or embedded sources enter the already bounded native window route, preserving small-job behavior, original order, source limits and three-slot LRU. Diagnostic coverage and continuation share bounded in-memory identity filtering: incompatible editor dimensions/bytes/modes or contradictory copies of any exact output ID invalidate that capture's evidence, not independent valid outputs. #2027 SUCCESS, new CI PENDING.

### Пакет 150 — короткий сжатый звук и неизменность исходной длительности
WebAudio failure for bounded supported compressed audio uses the existing private Android PCM fallback, copying selected ranges and releasing the lease. Only explicitly inspected video can be silent; standalone audio requires real PCM. Re-import and archived MP4 sampling preserve the first known source duration (unknown can be refined), reject contradictory fresh measurements beyond .25s and preserve linked trim chronology. No format, limit or ownership changes. #2028 SUCCESS, new CI PENDING.

### Пакет 151 — целостность архива и резерв длинного звука
Shared source-duration compatibility covers repeat decoding, bounded persisted history and in-memory observations. Compare all earlier rows within the existing history bound, including across unknown/intermediate measurements; incompatible known duration rejects that capture only. Sequential renderer commits a streaming split only after decoder metadata and connection succeed. Failed HTML metadata may retire the audio element and URL and enter existing native PCM planning when the current lease/input limits allow it. Aborts, invalid durations and unsupported input remain errors. #2029 SUCCESS, new CI PENDING; no limit or format changes.

### Пакет 152 — capture-wide diagnostic conflict exclusion
#2030 failed the newly added in-memory archive regression: compatibility with unknown or intermediate duration is not transitive, so rejecting only directly incompatible rows leaves misleading evidence. consistentDiagnosticEditors now rejects the entire conflicting capture ID after detecting any incompatible pair, matching persisted history behavior. The original regression remains unchanged. No audio, workflow, format, limit or ownership change; corrective CI PENDING.

### Пакет 153 — отмена полного декодирования и общий PCM блока
Archived MP4/WebM full decoding uses existing cancellation-aware wait deadlines for storage read, chunks and native commands; private abort cleanup is independent of the cancelled signal. Exact chunk length is required before transfer and the archived MP4's known duration/dimensions must remain current at native staging and proof commit. Unit-speed window audio reuses identical PCM sample ranges keyed by original blob and sample geometry/direction within one output block, preserving separate timeline positions and existing budget. #2031 SUCCESS, new CI PENDING; no format or limit changes.

### Пакет 154 — точная публикация и повторное использование изменённого темпа
Downloads candidates exclude capture-wide conflicting output history. Publication requires the exact current output before staging and before native finish; private transfer waits are cancellation-aware and verify exact chunk length. Abort cleanup remains independent; public commit still waits for native acknowledgement, not a rollback guarantee. Windowed tempo audio reuses identical pitch-preserved output within the current block, keyed by source/sample geometry, exact fractional trim, direction and speed; independent timeline positions and existing budget remain intact. #2032 SUCCESS, new CI PENDING; no format or limit changes.

### Пакет 155 — пакетное продолжение полного декодирования
NativeRecordingPanel exposes one explicit consent for up to three distinct unfinished saved MP4/WebM mode pairs, retaining the individual mode action. pendingFullDecodeBatch skips modes with any complete linked pair and uses existing half-completed-first priority. Each consented pair is revalidated against current evidence, camera/resource safety and cancellation before native stages; successful count requires both linked proofs. Single ownership lease and existing 180s deadline; no recording, rendering, publication, format or resource limit change. Editor: hasShortVideoInterval detects individually valid .2–.25s clips in multi-clip montage; planSequentialVideoRender allows those only in existing preserveGaps/window mode, retaining single-clip validation and continuous minimum. Existing bounded frame renderer samples exact timeline cuts at 2K/4K, retaining audio positions and all workload budgets. #2033 SUCCESS, new CI PENDING.

### Пакет 156 — пакетное возобновление выборочных цепочек и экспорта
NativeRecordingPanel reuses retained linked pairs and archived editor sources in batches of up to three distinct modes, with exact explicit consent and per-mode existing deadlines; skip previously complete stages, retain partial progress, no implicit new recording. distinctSavedDiagnosticModes preserves existing candidate order and limits duplicate mode work. Single valid short clips requiring separate audio or hidden/muted original use the existing window renderer; ordinary visible single clip retains the simple path. Engineering estimates now accrue upon implementation, CI remains separate; formal C/F/T unchanged. #2034 SUCCESS, new CI PENDING.

### Пакет 157 — пакетная публикация и короткие WAV-фрагменты
pendingDiagnosticDownloadBatch selects distinct modes with no historical publication from consistent uniquely identified outputs, max three. NativeRecordingPanel acquires one lease, asks explicit consent listing the modes, revalidates exact selected file and safety per transfer, retains separate existing 90s deadlines and verifies durable journal before proceeding. Previously published files are not automatically deleted; single explicit publication remains. WAV planning classifies short trims even without native decoder; actual sample windows, source identity/direction and shared PCM budget are unchanged. #2035 SUCCESS, new CI PENDING.

### Пакет 158 — независимое полное декодирование архивного MP4
pendingArchivedMp4Modes correlates the current planned mode with the durable original and retained editor observation, independently of WebM export. Existing full MP4 proof coverage excludes already complete modes. NativeRecordingPanel offers explicit single-mode and up-to-three-mode read-only continuation, exact selected identity, one ownership lease, cancellation and per-file deadline; no new recording/render/publication, no increased resource limits. Native current MP4 wait uses existing cancellation-aware deadline. #2036 SUCCESS, new CI PENDING.

### Пакет 159 — выбор доступного оригинала и детализация полного прохода
availableDistinctSavedDiagnosticModes chooses actual accessible originals before deduplicating by exact mode, retaining older captures when newer files are missing, bounded by existing journal and cancellable storage deadlines; no new capture on interrupted scan. auditPipelineModes optionally derives full MP4/WebM and linked-chain status from existing exact proof logic; the mode view exposes those separately and skips completed actions. Simple/sequential video playback explicitly requests pitch preservation on supported media engines (including legacy property), verifies speed; absent property retains browser default, not an independent pitch measurement. #2038 SUCCESS. New CI PENDING.

### Дополнение пакета 159 и коррекция 158.1
The current native MP4 decoder keeps immediate cancellation while translating an aborted wait into the established diagnostic-specific error; original regression retained, unresolved native wait regression added. #2037 FAIL on error message only; corrective CI #2038 SUCCESS. fullDecodeCandidates chooses an exact retained output with valid full WebM proof before the newest independently rendered output, preventing loss of historical full-chain evidence. Conflicting same-capture output identity still excludes evidence; a missing old output cannot count. No new limits or format changes.

### Интеграция 159 — доступные пары и архивный MP4
Before sampled pair continuation, NativeRecordingPanel checks the actual unfinished-stage files using existing bounded cancellable storage reads, then deduplicates by mode; skips missing newer candidates before consent. Archived MP4 full decode uses archivedMp4DecodeCandidates to retain exact alternate capture identities, selects accessible original (or matching current native source) before consent, then revalidates exact row rather than the newest deduplicated candidate. No camera or render on interrupted scan. Historical completed evidence is not a claim of current file existence; existing per-capture export journal replacement policy unchanged. #2038 SUCCESS, integrated CI PENDING.

### Пакет 160 — доступные полные цепочки и отдельный WebM, совместимость потокового звука
unfinishedFullDecodeCandidates retains exact alternate captures until accessible unfinished-stage files are selected, skips any mode with requested completed historical proof. NativeRecordingPanel reuses the existing single ownership and 180s overall full decode deadline for full chain or independent WebM-only continuation, max three distinct modes or one exact mode; no MP4 decoder in WebM-only branch, exact selected output revalidated, no capture/render/publication. Streaming soundtrack checks pitch/speed before committing cuts; existing standard or legacy flag, no pitch requirement at speed 1, unsupported altered tempo reuses eligible native bounded PCM fallback. No format/resource limit changes. #2039 SUCCESS, new CI PENDING.

### Пакет 161 — самостоятельная выборочная диагностика архивного MP4
archivedMp4SamplingCandidates derives pending three-position editor sampling independently of full native decode or WebM export, reusing exact planned durable original identity; completed sampled modes skipped. NativeRecordingPanel uses existing availability-aware single-mode/up-to-three-mode MP4 continuation, explicit consent and 45s per-file sampled deadline, durable proof verified after each file. Archived MP4/WebM sampling read and decode waits cancellable and bounded; no camera/render/publication or resource-limit increases. #2040 SUCCESS. New CI PENDING.

### Пакет 162 — независимая выборочная стадия WebM и оптимизация звуковых блоков
auditPipelineModes exposes independently sampled WebM modes from exact linked export observations, distinct from sampled MP4 and same-capture sampled chain. NativeRecordingPanel reuses full decode continuation ownership, availability scan, explicit consent and existing deadline for sample-only WebM, without MP4 decoder, capture or render; exact output proof revalidated. splitSequentialForWav merges consecutive internal video blocks with no windowed audio intersection, keeping PCM-active blocks bounded and original timeline/source/layer/transition semantics. #2041 SUCCESS. New CI PENDING.

### Интеграция 162 — продолжение экспорта только из сохранённых записей
Explicit saved-only continuation reuses existing single-owner saved native/archived and sampled-chain branches, exact selection and consent; returns before any mode change, permission request or fresh capture if retained sources cannot continue. Diagnostic export source read, save wait, readback, byte comparison and output decode are bounded and abort-aware; cancellation never credits the new output or automatically deletes an already committed/pending file. Original identity and existing resource limits retained. #2041 SUCCESS, integrated CI PENDING.

### Пакет 163 — архивный приоритет, отмена импорта MP4 и восстановление потокового звука
NativeRecordingPanel continues linked saved sampled pairs first, then accessible archived originals, then latest eligible native MP4, before any consent for fresh recording. Saved-only guard unchanged. importDiagnosticEditorClip bounds and cancels waits for native source, bytes, add-only write, readback, byte comparison and decoded frame; late write may remain without certification, never automatically deleted. Manual import checks current exact capture, safety, visibility and ownership. Streaming soundtrack metadata/duration and node setup checks occur before any timeline cut is committed; eligible native PCM fallback uses existing strict source duration verification and limits, retired media node disconnected. #2042 SUCCESS, new CI PENDING.

### Пакет 164 — отмена ожидания записи и компактный PCM при ограничении памяти
waitForDiagnosticClip applies the existing overall 45s deadline to each asynchronous status, sleep and journal wait via awaitEditorExportStep, returning unknown on timeout and cancelled on explicit cancellation. NativeRecordingPanel uses editorTrial for this wait, including visibility/unmount and stop; final journal assignment is guarded, no next recording without confirmed evidence. prepareSequentialAudio uses a shared compactNative path for eligible compressed/video sources when whole-file decode is unsafe or browser decode fails; same original trim, direction, per-source reuse, 24MiB PCM budget, native input/duration bounds and bounded cleanup. No new recording format or resource limit. #2043 SUCCESS; new CI PENDING.

### Пакет 164.1 — восстановление причины отказа аудиодекодера
compactNative returns false for an audio-only null PCM result, leaving the original caller failure intact. A confirmed silent video alone returns true without PCM; thrown Android errors still propagate. No source is silently omitted on unsupported audio. CI #2044 failed two existing error-contract assertions; recovery CI #2045 SUCCESS, tests unchanged.

### Пакет 165 — продолжение сохранённых файлов, совместный бюджет PCM
pendingNativeMp4Mode selects exact durable latest saved native MP4 independently of editor or WebM; completeSavedMp4 retains archive priority and fills an unused distinct-mode slot after consent. Downloads batch preflights retained availability before deduplication, keeps exact identity and public commit boundary. prepareWindowedWavSources reserves estimated window PCM alongside resident sources. Windowed 2K/4K/reverse export reuses PCM across adjacent small video windows with exact per-window scheduling and unchanged limits. Saved MP4/WebM and Downloads resource/status/plan reads use abort-aware bounded waits; ownership, consent and original preservation unchanged. Both native and archived batch MP4 decode accept a journal proof predicate before persistence; exact durable identity, chronology and independently completed sample totals must agree. Failed proof cannot overwrite prior evidence or advance to WebM. Windowed audio loading resolves absent stored video duration from the same local source decoder, respecting existing source dimensions and cancellation; valid duration remains mandatory. PCM window batching now budgets intersecting output ranges and one transient tempo-conversion input instead of charging every source in the project for each window. Silent native resolution is accepted only for inspected video; missing audio-only PCM fails. 164.1 audio-only failure contract retained. Independent full MP4 evidence is displayed even without editor import. Base #2045 SUCCESS; CI #2046 SUCCESS.

### Пакет 166 — восстановление длительности сохранённого MP4
An exact archived original with unknown duration is eligible for authorized refresh, not direct render. Reopen and decode the retained file before export, preserve original identity and chronology, retain only measured seek evidence, enforce the existing short-probe duration bounds. Resource/status waits before import/export and between saved stages now use abort-aware deadlines; cancellation prevents late acknowledgement from advancing the chain. Sequential and windowed export recover missing soundtrack metadata from a bounded WAV header or actual local media metadata, reuse the original and resolved duration across planning and PCM preparation, and release temporary decoder/URL on completion or failure. The direct single-export action supports explicit unknown-duration recovery with durable journal correlation, preferring existing usable metadata. Direct native full MP4 decoding uses the same pre-persistence journal predicate as batched decoding. Saved sampled/full-decode queues may enumerate alternate valid exports of the same capture before storage preflight and consent; coverage retains its original default selector, confirmed modes are skipped, and the selected output identity is revalidated after consent. Persisted export observations now retain distinct exact output IDs of the same capture across renders, sampling and Downloads updates; legacy unidentified rows still collapse by capture, conflicts invalidate all rows of that capture, and the existing 64-row retention bound remains. Historical files whose metadata was already discarded are not reconstructed by guessing. The current saved-chain action reuses an exact retained MP4 observation and accessible matching WebM before allocating import or render work; only missing metadata/sampling is refreshed, and absent files retain the existing import/render fallback. Explicit new export remains separate. Continuous rendering plans internal WAV cuts after resident PCM preparation; over-budget intervals are recursively subdivided down to the existing safe playback interval, retaining both video layers, source indices and silent runs within the existing 80-part bound. PCM estimation includes actual WAV format, conservative deferred native format, per-tempo-chunk rounding and transient source bytes. No new recording, no overwrite of original, no new storage or memory limit. Missing-file fallback distinguishes explicit absence from a storage error; failed reads cannot initiate duplicate import/render. Manual saved-chain continuation verifies the durable journal and new imports with unknown duration can recover metadata. Integrated after #2046 SUCCESS; CI #2047 SUCCESS.

### Пакет 167 — продолжение архива и точный бюджет окон PCM
readOptionalPersistedClip differentiates an explicitly absent IndexedDB key from corrupted storage or transaction failure; every saved-file preflight and resume shares that contract. Archived continuation after metadata recovery may reuse an existing exact compatible WebM rather than always render. Explicit new export remains separate. Windowed 2K/4K audio batching uses the same actual WAV-format and deferred-native PCM estimator as continuous rendering, within unchanged one-second batch and 24 MiB limits. Base #2047 SUCCESS; CI #2048 SUCCESS.

### Пакет 168 — восстановление метаданных WebM и пиковый бюджет обратного звука
Saved-chain continuation prefers already valid exports, then may refine an explicitly unknown duration of the same retained WebM using actual decoding and exact source trim constraints. Original output ID, chronology and historical Downloads receipt remain intact, sampled positions reflect measured evidence only; old full-decode proof with unknown duration does not match the refined identity. Before full compressed audio decoding, unique reverse trim copies are included in the peak PCM estimate; if the full decode and reverse copy cannot fit together, eligible native PCM trim extraction can avoid the whole decode. Existing memory limits and failure behavior remain. Base #2048 SUCCESS; CI #2049 SUCCESS.

### Пакет 207 — bounded telemetry with actual-operation ownership
Mesh keeps one timed outcome and one raw completion observer per unresolved DeviceMetrics/Battery/Storage read using createBoundedRead. Native lease shared across mesh instances; browser reads per mesh. A timeout yields null without reissuing or attaching callbacks to the outstanding raw operation; actual completion releases the lease, a future poll gets fresh data. Late answers are not published as current telemetry. Existing native/browser fallback, deadlines, poll cadence, device metrics and recording/peer semantics preserved. Strict TS + 10000-poll stress test PASS on exact helper blob; three new regression tests; #207 full CI pending. #412 prior mumu720 11/11, #2088 1658/1658 and Gradle pass, signing fails. No physical MuMu confirmation.

### Пакет 206 — MuMu target and staged startup
Owner's current target: MuMu 6.8.9.0 Android 15/WebView 110.0.5481.154.1, Vulkan 1.3.215, SM-P615N / emulated Adreno 640, Intel i3-8100 / UHD630 Windows 10, 4 vCPU, 4 GB, 720×1600 at 60 FPS. Previous 8GB/1080×2400 superseded. Sole Google CI profile API35/SwANGLE/mumu720 full eleven tests; 320 dpi approximates phone layout, actual MuMu DPI unknown. No claim of same engine, WebView or performance. Keep Chrome69/minSdk and phone/fold compatibility. MulticamApp waits for existing cached capability completion before native tab mount, shell/nav/UiFreezeNotice remain; browser path unchanged. ConnectModal imports QR encoder only on generation and decoder before non-preemptive camera acquisition, bounded import and generation/alive checks preserve cancellation. Same QR/capture/data behavior, no output limits changed. #411 11/11 previous full profile, #2087 1656/1656 and Gradle pass, signing fails. New profile/production tests pending; no proven MuMu fix or measured speed gain.

### Пакет 205 — one owner-approved regular Android profile
Owner explicitly limits regular automation to one API35/SwANGLE/full Google emulator with all 11 existing scenarios. Same profile on infrastructure-only retry, no CPU experiment, unchanged application, compatibility gates and exact XML evidence. Seven former profiles archived as historical diagnostics, not repaired or required. API35 matches reported MuMu Android version only, not MuMu engine/WebView110. #410 chosen profile 11/11 zero skips, initial pass on 8705b9f2; new CI pending. Direction 3 merged into 2 as available automated evidence, no physical device verification in programmer backlog.

### Пакет 204 — defer single and dual saved-video verification
CameraTab and dual-live-recording no longer statically import clip-playback or clip-checkpoints. The existing persisted-clip verification paths dynamically import them only after confirmed storage commit; same first-frame, duration, FPS and late-frame checks, independent error semantics and playback evidence, no capture/UI/format change. A failed verification import never deletes saved clips or turns durable single save into save failure. 8/8 source checks PASS; runtime CI pending. #2085 1655/1655 unit and Gradle PASS, signing FAIL; #409 4/8, 46/68; 2-core retry unsuccessful, old isolated MAIN HardwareRenderer stall 7505ms; no proof of cause or actual performance change. Owner 14.12.2026 closes Astra as active direction, retaining only №2/№3 and history.

### Пакет 203 — exact instrumentation results and host CPU retry experiment
All eight initial profiles retain four guest cores, API, GPU, resolution, build, suite and timeouts. Only the existing infrastructure retry uses two guest cores on SwiftShader to test host CPU contention; SwANGLE stays four. Retry on altered cores must be identified, not presented as an independent four-core pass. Host CPU count, guest core count, CPU PSI, QEMU thread states/wchan and shutdown logs retained. Python stdlib XML summary per attempt checks exact 11 full/1 isolated test names and class, rejects failed/skipped/missing/duplicate/unexpected or invalid reports; Gradle zero exit requires complete evidence, no aggregation of retries. 11/11 local parser fixture tests and 4/4 real archived XML classifications pass on exact staged blobs. #2084 1654/1654 unit/Gradle PASS, signing FAIL; #408 4/8 and 46/68. Two actual archives show launcher ANR and subsequent guest log silence around camera module request, no sampled OOM, cause unproven. No production app change. Full new CI pending.

### Пакет 202 — bounded heartbeat and independent freeze evidence persistence
AndroidFreezeNotice does not release its pulse lease on a JS wrapper timeout: the real promise settles first, with lifecycle check before dispatch. The 2s heartbeat schedule and independent native probe/deadlines are unchanged; an indefinitely lost raw callback is not retried in the same mounted notice. UiFreezeMonitor logs primary evidence before I/O, queues latest report persistence on a separate single daemon writer (capacity 2), and optional environment queries on a separate single daemon sampler (capacity 1). No disk or Binder environment calls in the watchdog check. The sequence and stored report identity guard enrichment; separate storage lock serializes primary/enrichment/clear, clear invalidates older pending writes. All primary events logged even if disk blocked; no guarantee of disk persistence in a stuck OS. Existing 4KB limit and recovery behavior preserved. #2083 1651/1651 unit/Gradle PASS, signing FAIL; #407 4/8, 46/68 vs 47/68. Two downloaded archives show baseline responsive, camera local resources then guest log silence, no proven cause. 12/12 staged source checks PASS; added runtime tests pending CI, no actual emulator fix established. GPU/matrix/app features unchanged.

### Пакет 201 — camera panel commit and audit bridge lifecycle
CameraPanelCommit is a nonvisual sibling inside each real lazy camera Suspense boundary. Its passive effect notifies geometry via the existing multicam-tab-rendered event and opens the initial audit-ready gate only after committed panel DOM. CameraAuditBanner retains its existing responsive-frame scheduling, state and saved evidence; neither metadata permission/service work nor coverage refresh starts before the first committed panel. Existing independent audit survives mode changes. CameraAuditPlugin checks destroyed/finishing Activity before permission, late permission callback and IO dispatch/queued execution, revalidates before new service startup, handles rejected submissions, marks destroyed before executor shutdown; existing service is not stopped. #2082 1647/1647 unit and Gradle PASS, signature gate FAIL. #406 4/8, supplementary 47/68 vs 46/68, compact retry a00 actual cold camera DOM+JS 30064ms/20 samples PASS then a0 device loss; permission window was also present, no user-touch or MuMu proof. Four SwANGLE full profiles 11/11 without skips. 14/14 staged source checks PASS, new runtime tests added but local execution unavailable, full CI pending. No matrix or production feature/format changes.

### Пакет 200 — defer audit evidence graph during camera startup
CameraAuditBanner defers four direct runtime dependencies (initial-audit-coverage, diagnostic-media-observations, native-diagnostic-frame-decode and diagnostic-full-decode-evidence) until a completed passport is read in the existing deferred refresh. Revalidate alive/visible after imports, then take the same consistent storage snapshot and use unchanged coverage functions. The lightweight audit-coverage-summary exports the unchanged event name and sampledPlanComplete predicate with type-only dependency; initial-audit-coverage re-exports both for existing callers. No feature, data, visual or proof semantics changed. Readiness now queries the full window service dump, accepts focus formatting whitespace and decimal uptime, extends sampling window to 90s to allow 3 samples at guest uptime >=90s; same reachable fallback, all eight profiles and instrumentation criteria unchanged. #2081 1646/1646 unit/Gradle PASS, signature gate FAIL; #405 4/8, four SwiftShader device losses. Downloaded archives 16612088530 and 16612222395 confirm empty focus, guest log silence before host QEMU disappearance, no sampled OOM, only Crashpad settings.dat. Local exact staged Bash predicate 10/10 and syntax PASS, TypeScript completion predicate equivalence 4097/4097 PASS; full new CI pending. QEMU/MuMu root cause and performance effect not proven.

### Пакет 199 — emulator startup readiness and actual camera mount evidence
Host-only readiness samples sys.boot_completed, guest uptime >=90 seconds and a focused non-ANR-labelled window three consecutive times; bounded 60-second sampling window (individual ADB calls bounded), reachable slow devices still run unchanged tests, disconnected devices fail and retain existing retry policy. Cold-start test requires actual CameraTab DOM before and throughout 30-second idle samples, preserving prior navigation/JS assertions and callback deadlines. Generated test XML/HTML are archived per attempt and old generated report directories cleared before running to avoid stale evidence. Crashpad file metadata recorded on device loss; no raw host dumps uploaded. All eight profiles, GPU configuration and production app unchanged. #2080 1645/1645 unit/Gradle PASS, signing FAIL; #404 4/8, SwiftShader losses despite preassembly; two inspected archives show system launcher ANR and old build MAIN HardwareRenderer stalls, available RAM. Local shell predicate 6/6 and syntax PASS; full new CI pending. No proof of QEMU/MuMu root cause.

### Пакет 198 — bounded instrumentation MAIN dispatch and preassembled test APKs
The existing emulator precompile assembles app and instrumentation debug APKs before QEMU starts. The connected Gradle command retains the entire instrumentation suite but bounds worker concurrency to two. No matrix, GPU, assertion, production app or deadline is changed. BoundedInstrumentationTask wraps eight WebView lookups and the diagnostic software layer operation in a 12-second FutureTask deadline; a queued timed-out operation is cancelled/removed without interrupting Android MAIN, original exceptions/assertions propagate, timeout records MAIN stack and explicit failure marker before cleanup. Watcher includes this marker. Host-JDK test four scenarios PASS on exact staged sources. #2079 1643/1643 unit and strict TS/Gradle PASS; signature gate FAIL. #403 four SwANGLE profiles PASS, all four SwiftShader lose QEMU, including old build. Artifact 16597697979 shows system launcher ANR before app, MAIN HardwareRenderer stall and available guest/host memory, no sampled OOM; exact QEMU/MuMu cause remains unproven. New CI pending.

### Пакет 197 — sustained foreground recovery and durable failure classification
MainActivity revalidates current monitor ownership, nonterminated renderer and the same 12-second foreground heartbeat deadline for both native renderer callbacks and watchdog-posted recovery; WebViewRecoveryPolicy uses actual heartbeat/uptime without changing the deadline. An unsuccessful native dialog show clears its prompt state. The instrumentation common finally logs non-assumption primary failures before cleanup and cleanup failures before rethrow/suppression. Existing shell retry condition uses streamed logcat marker and recognized XML assertion types, retaining all former failure messages; loss of device cannot erase an already observed test assertion. No app GPU mode, tests/deadlines, camera ownership or media data changed. #2078 unit/strict TS/Gradle PASS, signing gate FAIL; #402 5/8, old SwiftShader 37.1.11 isolated PASS, current 37.3.10 three profiles device loss. Local isolated policy 7/7 and shell 4/4 PASS; full CI pending; exact QEMU and MuMu root cause not proven.

### Пакет 196 — strict optional-property fixture and Gradle dependency cache
The new equivalence fixture omits outputClipId for legacy rows instead of assigning undefined under exactOptionalPropertyTypes. No change to production contracts or regression counts. Shared setup-java Gradle dependency cache keyed by Gradle configuration and JS lockfile reduces repeat Maven downloads; bounded 429 retry remains. #2077 1641 unit PASS, TS failed before Gradle; #401 4/8, 3 QEMU losses, one Maven precompile failure. All eight profiles retained; exact emulator crash and MuMu freeze remain unconfirmed. CI pending.

### Пакет 195 — indexed export identity validation
consistentDiagnosticExports retains last-64 validation, original order and duplicate records, but validates capture mode and exact file identity by Map and excludes every row of any conflicted capture. auditMediaModeSets indexes validated editor/export rows by capture ID and verifies the original mode once outside the editor loop. The duplicate identity check is redundant after strict export validation. No change to proof requirements, persistence, GPU settings or emulator matrix. Comparison regression with former algorithm plus standalone JS equivalence 3000 cases PASS; full CI pending. #400 4/8, all four SwiftShader device losses, old-build precompile passed; #2076 unit/Gradle PASS, signature gate FAIL. No claim of MuMu fix.

### Пакет 194 — avoid duplicate camera evidence work
CameraAuditBanner reuses one editor/export snapshot per coverage refresh. fullDecodeCandidates validates bounded export and MP4 proof histories once, indexes compatible records by capture ID, and preserves order, identity, duration, conflict rejection, and decode proof contracts. Regression covers independent capture groups and conflicts. CI precompile retains Gradle exit status with pipefail, retries only observed Maven HTTP429 at most twice, no dependency/version changes or skipped profiles. #399 confirms 4/8; three SwiftShader device losses, one precompile rate limit; #2075 passes unit and Gradle, signing gate fails. Exact freeze cause remains unproven. CI pending.

### Пакет 193 — confirmed API28 and early emulator host evidence
#398 4/8 profiles pass on 4396ad0f; API28 11/11 including real playback progression and teardown, no skips. Four API35 SwiftShader profiles fail. Native MAIN stall triggers existing live stack watcher before the test assertion; host QEMU snapshot precedes CDP and Binder probes, host memory pressure and cgroup events sampled periodically, bounded kernel/coredump listing on infrastructure loss. No change to production app, deadline or mandatory matrix. Old recovery assertion updated to require monitor epoch guard. Exact QEMU exit and user MuMu freeze causes remain unconfirmed. CI pending.

### Пакет 192 — preserve original test failure, decoded playback evidence and monitor ownership
All eight Activity test scopes preserve an original exception/assertion and attach subsequent cleanup failures; a skipped test cannot hide a cleanup failure. Instrumentation captures timeupdate/playing events before Play and requires advancement of a ready, non-paused, non-seeking video with nonzero dimensions. Existing 15-second fixture, JS responsiveness, navigation, deadline and all profiles retained; explicit playback assertion is not an infrastructure failure. Evidence is decoder availability and advancement, not proof of physical presentation of every frame. Production watchdog ownership is bound to a returned monitor epoch; late old Activity pause/destroy cannot stop the new watchdog, stale WebView plugin traces/pulses are filtered by identity and queued MAIN callbacks by epoch. Both recovery flags are cleared independently. API28 instrumentation explicitly requests normal HOME after finish to test deferred destruction; 12s requirement unchanged. #397 completed 3/8; exact MuMu freeze cause remains unproven; CI 192 pending.

### Пакет 191 — bounded Activity teardown evidence
Instrumentation requests finish and observes Activity.isDestroyed on MAIN via bounded latch, not cross-thread reads or unbounded runOnMainSync. Preserve 12-second deadline, fail with MAIN stack and last watchdog report, allow live host evidence capture. MainActivity logs destroy/bridge boundaries without changing ownership or cleanup behavior. CI watcher captures explicit teardown failure and preserves its classification as a failed test. No relaxed emulator matrix or assertion. Root cause not yet proven.

### Пакет 190 — new Astra WebView freeze review and real emulator verification
EditorPro avoids writing an unchanged restored project on mount; actual edits retain debounce and flush semantics. Timeline and monitor/header geometry use observeEditorGeometry, coalescing resize notifications into one RAF and cancelling on unmount; legacy window resize/orientation fallback remains. Trace React commit and initial library scan to distinguish stages. Old source assertion follows the relocated implementation and both call sites, behavioral tests retain coalescing/cleanup coverage. Existing eight Android emulator profiles enabled on active branch, actual #395 diagnostic results 3/8, no claim of exact MuMu/WebView110 reproduction. Three current reporting directions defined in AGENTS2/PROGRESS supersede archived six-row reporting; no feature removal. Code/test CI pending.

### Пакет 189 — opaque camera parameter sheet
Only the CameraTab parameter sheet changes its paint: solid theme background with old-WebView sRGB fallback, opaque sticky header, no glass/backdrop filter. Transform-only 160 ms enter/exit tween; no opacity animation, reduced-motion overrides movement. Accordion arrows start at their correct angle without mount animation; interactive rotation retained. Existing region/focus/Escape, scroll and fold/tablet geometry, recording and camera ownership unchanged. Built-app browser smoke covers computed opacity and background alpha in both themes and close. Physical frame cadence is not claimed. CI pending.

### Пакет 188 — fail-closed Android installable release delivery
Android CI may compile without signing, but must fail before upload if persistent signing is absent. Both archives must pass ZIP integrity; APK signature and certificate digest must match the configured keystore, AAB must be signed and contain the expected certificate; aapt verifies app ID, build version, API 24 minimum and launchable MainActivity. Only successfully checked signed APK/AAB are published as artifacts and exact-commit GitHub prerelease. No ephemeral keys, no app ID change, no automatic uninstall; existing installation upgrade requires matching signer. Owner-side one-time signing setup uses local key and GitHub secrets, never repository files. No functional C/F/T changes. CI pending.

### Пакет 187 — atomic recording persistence and cache setup rollback
A synchronous IndexedDB add failure after an earlier group member was queued explicitly aborts the readwrite transaction, preventing partial group persistence. Read-back requires one successfully retrieved record per requested clip before sampled bytes can establish evidence. Read setup failures abort the active transaction. Derived cache read/write/cursor setup failures also abort; failure of the second clear rolls back the first. No original media is deleted, replaced or automatically re-recorded; preview cache remains separate. Base #2067 SUCCESS, new CI PENDING; two targeted regressions, local NOT RUN.

### Пакет 186 — alternate retained output and exact release identity
Incomplete decoded evidence permits another independent retained WebM for the same source; storage/cancel/identity failures remain terminal and incomplete retained files do not trigger a duplicate render. Signed prerelease publication targets the exact built SHA, verifies the real tag before upload, and accepts existing assets only when size and SHA256 match. Signing policy, versioning and gates unchanged. Base #2066 SUCCESS, CI #2067 SUCCESS. Available A/B implementation tasks have no further enumerated remainder; independent release stabilization is active, original 37-section acceptance source remains unavailable.

### Пакет 185 — forward pitch fallback and independent export sampling
Audible forward speed changes use the existing bounded frame-window and PCM pitch-preserving renderer when the media element cannot explicitly preserve pitch. Muted or detached audio does not force this route; unsupported workloads are rejected rather than silently changing pitch. Continuous renderers honor the pitch capability result. Fresh and recovered WebM duration evidence is retained independently from compatible actual seek targets; mismatched/non-finite targets receive zero seek credit. Base #2065 SUCCESS, CI #2066 SUCCESS.

### Пакет 184 — retained continuous video decoders and measured simple export duration
Continuous render retains only the current original and URL for subdivisions of the same original plan index, including the secondary layer when identity matches. New original entries still load separately; inactive layers release their resources. Each interval validates trim seek, decoded frame readiness, duration and synchronization. The single-source renderer uses the shared duration gate, with the exact measured diagnostic or persisted ordinary source duration supplied by the caller; unknown metadata cannot silently authorize an unbounded trim. Base #2064 SUCCESS, CI #2065 SUCCESS.

### Пакет 183 — exact MP4 continuation completion and bounded PCM fallback
All resume import/refresh/retained branches verify exact capture identity, duration, chronology and required sampling completion before returning success. An old unknown-duration import can recover through the exact saved native source with measured duration and existing add-only byte readback; no camera restart. A browser PCM allocation exceeding remaining budget is discarded before compact native trim fallback; known audio cannot become silence. Existing ceilings unchanged. Base #2063 SUCCESS, CI #2064 SUCCESS.

### Пакет 182 — retained import measurement, truncated PCM fallback and browser startup
Exact MP4 re-import uses retained measured duration when native metadata is unavailable and rejects conflicting mode/native duration; invalid sampled targets never add seek evidence. A browser audio decode shorter than the requested trim may recover the same source through native compact PCM; known audible media cannot become silent. Browser smoke test retries only startup (two isolated profiles, bounded time, stderr and cleanup), with unchanged application assertions. Base #2062 FAIL on Chrome startup; CI #2063 SUCCESS.

### Пакет 181 — measured Android import duration and sample-aligned reserve
The exact read-back MP4 import may use the already measured native duration from a completed saved timeline when WebView duration metadata is unavailable. Contradictory measured duration is rejected; first-frame and real seek evidence remain separate, unknown or mismatched targets do not receive seek credit. Resolved normal-speed PCM reservation now uses actual sample-aligned cache identity and frame counts while preserving fractional mixer offsets, with conservative deferred/tempo estimates and the same budget. Base #2061 SUCCESS, CI #2062 FAIL (Chrome startup).

### Пакет 180 — retain partial measurement and recover storage acknowledgement
A failed add-only save acknowledgement may be recovered only by reading the exact persisted output and validating type/identity/existing byte comparison; cancellation cannot certify. Compatible newly measured duration is recorded independently of the requested three-position success for both WebM and archived MP4, enabling later seeks on the exact retained file; an unsuccessful repeat seek of a known-duration MP4 leaves existing proof unchanged. Tempo reserve deduplicates identical source identity, format, original trim and timeline geometry, preserving chunk-boundary equivalence and the existing memory ceiling. Base #2060 SUCCESS (повтор после сбоя запуска Chrome; код не менялся), CI #2061 SUCCESS.

### Пакет 179 — new render completion and native window reservation
A fresh render from the diagnostic resume route follows the same source/identity/duration/seek completion contract as a retained result: render progress is capped at 99 until all requested evidence is available, sampling the same file rather than rerendering when needed. Windowed speed-1 native reserve deduplicates identical ranges of a single resolver because package 178 guarantees one resolved PCM entry per group in a block. Unknown format still uses upper accepted sample rate/stereo; distinct resolvers/directions/ranges and tempo chunks remain independent. Base #2059 SUCCESS, CI #2060 SUCCESS (повтор после сбоя запуска Chrome; код не менялся).

### Пакет 178 — resumed output identity and grouped window preparation
Resume validates the exact saved WebM identity, allowing only unknown-to-measured duration refinement, and requires actual sampled positions for sampled continuation. Windowed PCM groups active cuts by original source/resolver, resolves once per group, retains original mixer ordering and existing conservative memory budget. Updated obsolete test assertion to include known MP4 duration. Base #2058 FAIL, CI #2059 SUCCESS.

### Пакет 177 — archived MP4 seek recovery and exact refreshed identity
The exact archived MP4 may use previously measured duration for real seek targets when HTML metadata is unavailable, preserving chronology and rejecting contradictory or unknown duration credit. Full linked archived MP4 decode receives the refined editor observation after recovery, not the obsolete pre-recovery pair. Deferred native PCM reservation is conservative until object identity is known (LRU may reopen a decoder within a block); only already resolved identical PCM windows deduplicate. Base #2057 SUCCESS, CI #2058 FAIL (old decoder mock assertion).

### Пакет 176 — sampled seek using already measured exact duration
When WebView duration is unavailable, an explicitly sampled exact retained WebM with measured duration may use the prior measurement to choose bounded middle/tail positions; actual decoded seek events and dimensions are still required. The evidence distinguishes seek-target duration from new measured metadata, rejects inconsistent positions/metadata, and cannot give sampled credit to unknown-duration rows. Strict TS2379 fixture fixed by omitting the absent optional field rather than widening types. Base #2056 FAIL, CI #2057 SUCCESS.

### Пакет 175 — native WebM duration recovery and shared PCM reserve
Authorized individual and grouped full WebM decode may recover unknown duration when HTML metadata is unavailable, with the exact durable original source. Native MediaExtractor exposes measured track duration only after complete decoder coverage and matching actual head/tail PTS within tolerance; TS validates source trim and exact identity before refining the existing row and recording the full proof. No guessed FPS duration or sampled-seek credit. Existing windowed mixer reserve counts identical speed-1 intervals on the same source and format once, consistent with existing block cache; tempo reserve remains conservative. Base #2055 SUCCESS, CI #2056 FAIL (strict TS2379 in test fixture).

### Пакет 174 — private recovery, public commit receipt, tempo order
Unmeasured WebM remains selectable for private recovery but is excluded from public download selectors, batches, availability checks and transfer entry point until duration is known. A valid acknowledgement for an already committed native finish is journaled even if cancellation occurs during finish; subsequent transfers remain cancellable. Pitch preparation prioritizes shared-source jobs that release PCM before expansion without changing timeline indices or memory ceiling. Base #2054 SUCCESS, CI #2055 SUCCESS.

### Пакет 173 — незавершённый WebM и обработка темпа по источникам
A newly rendered, persisted, byte-verified and first-frame-readable diagnostic WebM with unknown duration retains its exact provisional observation (seek=0), but the operation reports incomplete and never reaches 100%. Existing authorized recovery measures the same output against the exact source trim; measured incompatible durations and cancelled operations are not credited. Sequential PCM prepares and stretches one original's group before decoding the next, drops temporary buffer references, retains timeline order and reuse, and charges prior prepared buffers to the same fixed memory ceiling. Base #2053 SUCCESS, CI #2054 SUCCESS.

### Пакет 172 — восстановление исходного MP4 в сохранённых очередях и actual PCM compaction
Authorized linked sampled/full queues admit an exact retained pair whose original duration is unknown and whose export is potentially compatible with the short render contract. Preflight requires the actual original even when historical sample/full proof exists; after consent measured source duration is recovered, the exact WebM trim is validated, and previously matching full WebM proof is reused. Unknown metadata remains excluded from ordinary export/full chain coverage. Existing cancellation, lease, private files and bounded operations are preserved. Sequential audio can compact a larger-than-half range if actual decoded PCM plus future tempo output fits only after release of the whole buffer and the temporary copy allocation fits the existing peak budget. Base #2052 SUCCESS, CI #2053 SUCCESS.

### Пакет 171 — выбранный WebM и tempo PCM peak
Explicit selected-file sampled/full decoding restores unknown WebM duration before proof using an exact durable earlier imported MP4; unknown source duration is measured from the existing original, chronology and identity remain unchanged. A current lease, cancellation and free native service are required throughout; no new capture, render or publication. Ordinary sequential PCM peak estimate includes unique pitch-preserving tempo output copies as well as reverse trims; valid WAV/native compact ranges use the existing bounded path and fixed budget. Base #2051 SUCCESS, CI #2052 SUCCESS.

### Пакет 170 — связанная диагностика WebM и bounded WAV reverse
Linked sampled recheck optionally admits an unknown-duration exact saved WebM with a known eligible source; normal coverage remains unchanged. Preflight reads that output even if its old sampled flag was set, and consented continuation recovers duration and three positions before confirming the linked mode. A recoverable metadata flag enables per-mode WebM actions without claiming completed export. Ordinary sequential PCM uses the existing bounded WAV trim path when a conservative whole decode plus reverse-copy estimate exceeds the fixed memory ceiling and the actual PCM header matches the source duration. No new storage, renderer, capture or memory limit. Base #2050 SUCCESS, CI #2051 SUCCESS.

### Пакет 169 — независимое продолжение WebM с неизвестной длительностью
Authorized saved-file decode queues optionally include exact retained exports with unknown duration when a linked source has a valid short render duration. Default coverage never counts unknown duration as a completed export or full decode; recovery reads the retained WebM and persists measured metadata before using its refined identity for sampling/full decode. No new capture/render/publication. A fresh or restored MP4 import completes missing seek positions before the requested three-position chain advances. Base #2049 SUCCESS; CI #2050 SUCCESS.

### Справочная навигация
В архиве сохранены: §1–2 назначение и полный сценарий приложения; §3 интерфейс (камера/редактор/настройки); §4 стек, глобальное состояние, P2P, native bridge и storage; §5 Android; §6 файлы; §7–8 редактор и компоновка; раздел «Первоначальная диагностика камер» и датированные пакеты — уточнения актуальной реализации. При конфликте технических описаний сверять более поздний относящийся контракт и исходный код. Не принимать исторический PENDING или FAIL за актуальный статус.

---

## АРХИВ — исходный текст до этой редакции (сохранён дословно)

# MULTI-CAM POV (MultiCam Studio) — Complete Architecture & Control Reference

## 2026-12-03 — CURRENT accelerated completion architecture / утверждённое ускорение после пакета 123

This is the authoritative current execution boundary together with the first active section of AGENTS2.md and the top checkpoint of PROGRESS.md. Older A–D descriptions and CI states below are historical; compatible safety and runtime contracts remain binding. No runtime or workflow change is made by this documentation update. Latest verified code baseline `59c1c094c28ad272d461b0c6089aec7dce0350d3`, [CI #2002](https://github.com/BauRP/project-resurrector/actions/runs/47075487036) SUCCESS (1494/1494 tests, 252/252 files, strict TS, SPA, Android9/WebView69, Capacitor, APK/AAB and artifact verification); public release skipped, no persistent signing key. No new formal credit until each candidate meets its full original criterion.

### Dependency map and release sequence
1. Foldables + tablets (historical B): reuse display-topology.ts, tablet-layout, existing WindowManager/VisualViewport source, native-preview-placement, CameraTab/NativeRecordingPanel, EditorPro and existing CSS. Complete shared real geometry, proportional crop, rotation, timeline/recording continuity, accessible touch/text, secondary/cover layouts and overflow for remaining F/T criteria. F-07/T-07 candidates have green #2002; confirm full criterion, not hardware claim. Do not duplicate adapters per brand, invent OEM modes, restart healthy recording on layout changes or alter unaffected phone design.
2. Practical camera diagnosis (historical A): C=43/43 programmatic index frozen except demonstrated bug/dependency. Reuse native capture/ownership/service, CameraAuditService, current catalog/plan, durable exact captureId/passport, actual saved media decoding and production editor/export. Match remaining original 37 sections to existing implementation, close missing chains with consent, bounded resources, cancel/resume and exact identity. Metadata is not an observation or finalized recording. Reuse valid evidence without repeating sensor trials.
3. Editor/audio/export (historical C/В): reuse existing EditorPro/EditorTab, editor-sequential-render, editor-sequential-audio, editor-reverse-video, native audio decoder and established storage/renderers. Identify the precise remaining approved duration/layer/2K/4K/audio/tempo/reverse/pitch/synchronization requirements; complete them without arbitrary limit increases, duplicate pipelines or rewriting large modules. Maintain resource bounds, original files, project durability, cancellation and truthful output identity.
4. Final stabilization/release (historical D/Г): only after approved functionality is complete; validate cross-component behavior, safety, data integrity, resource load and Android compatibility, repair real defects, one final build. Independent prerequisite fixes can precede their scheduled block. Physical device/OEM acceptance and persistent signing are separate owner-side release conditions, not agent software backlog. Main and Astra remain unchanged.

### Efficiency and verification boundaries
- 80/20 feature completion versus fixes/essential verification; critical data/safety/CI defects first. Freeze confirmed functions; avoid wholesale rewrites of NativeCaptureService, styles, EditorPro, NativeRecordingPanel and CameraTab. Reuse production contracts rather than create parallel subsystems.
- Read active rules, current checkpoint and relevant architecture only; retain historical text. Specify original acceptance ID, completion criterion, dependencies, evidence and next action, maximize coherent completed requirements per cycle. A shared implementation can close multiple criteria only with actual evidence.
- Before push check strict TS (including optional/undefined, tuple/index semantics), identifiers, imports/exports, syntax, related fixtures and test environment. Fast strict TS and targeted behavioral tests when environment supports them; otherwise NOT RUN. Convert brittle source assertions only where touched and preserve protection. One full existing CI per coherent code package, no redundant full builds, no weakened gates or workflow changes. Do not stack new feature commits on failed/unconfirmed CI; in current request prepare next dependency block while CI runs without claiming completion.
- Save code and concise PROGRESS atomically, update only changed architecture contracts and authorized rules, verify saved SHA. Keep report and six-direction graph, distinguish formal C/F/T and engineering estimates. Targets 90–95% successful completed CI, 30–50% less rework and 1.5–2× requirement-closure rate are measurable goals, not achieved results or promised schedule. Use the analysis baseline in PROGRESS, do not treat CI machine time as developer time. No scope expansion, no skipping approved functionality, no background promises.

---

**Historical architecture and checkpoints follow; current execution order and CI are defined above.**

## 2026-12-03 — Release-oriented development architecture / стратегия 80/20 (утверждено владельцем)

This is an approved development-process and architecture boundary, not a new runtime feature or evidence that a feature is complete. It supersedes older 50/50 resource instructions; AGENTS2.md is the authoritative current policy, PROGRESS.md the current execution ledger. Preserve existing functionality, APIs, data, Android compatibility, safety contracts and user-approved scope. Astra remains paused and main unchanged.

### Functional dependency blocks and stable boundaries
- **A — capture and first-run diagnosis:** reuse the actual Camera2/WebView ownership guard and existing native foreground service, recorder lifecycle, bounded diagnostic plan, durable history, real file identity/captureId, media decoding and editor/export chain. Complete remaining approved C-14/C-39/C-40 and diagnosis requirements; do not introduce a second capture pipeline, competing sensor owner, implicit recording permission or fake proof. Declarations, actual sensor observation, finalized file, decoded frames and exported file are distinct evidence. Preserve cancellation, resource bounds, interrupted files, consent and exact resume identity.
- **B — foldable/tablet UI:** keep the existing single display adaptation/WindowManager and VisualViewport geometry source, shared measured layout, native preview containment, camera/settings/editor/navigation surfaces. Complete remaining F/T scenarios together, including layout transitions, safe areas, large text/accessibility and overflow; no independent per-brand duplicate adapter, fabricated geometry or recorder restart just because UI resizes. Retain original screen/layout behavior for unaffected configurations.
- **C — editor/export:** extend only missing approved montage/audio/export capabilities, reusing existing renderer, bounded resource windows, storage, original media, playback and cancellation contracts. Close the exact missing requirement rather than repeatedly increasing arbitrary thresholds. Preserve input/output identity, error handling and independently confirmed saved files. Diagnostic pipeline reuses production editor/export, not a mock alternative.
- **D — final stabilization/release:** after all approved functionality is complete, validate interaction of these blocks, security, durability, load and Android compatibility, fix actual defects, then final build. Persistent signing and real-device acceptance remain separate release conditions. No new scope or postponed approved feature.

### Execution and confirmation contract
80% resources toward finished missing functionality, 20% fixes/necessary checks/build/persistence, critical data/safety/blocking defects first; use unneeded reserve for functions after mandatory checks. Freeze confirmed implementations except actual defect/security/compatibility or an outstanding approved requirement. Work one substantial dependency-aligned package at a time, use existing acceptance matrices and a finite residual ledger; read current stop point and relevant architecture, not repeated full project audits. Verify changed interfaces, related test fixtures and strict TS/native dependencies when technically possible, prefer behavioral tests over fragile source-string checks without weakening coverage. One complete existing CI per coherent code package (tests, TS, SPA, Android9/WebView69, Capacitor, APK/AAB and artifact verification); repair red CI root cause and rerun necessary checks, never disable gates for speed. Preserve exact commit, tests and build status, report local NOT RUN if unavailable. Keep code and progress journal atomic in working branch. No build required for this documentation-only change; no workflow modification authorized. Measure closed requirements and green-build rate, not file/test counts or inflated percentages. 1.5–2× is a target only, no promised time. Current latest failed code CI #1992: 1480/1481 passed, stale interval-photo source-string assertion; repair without dropping background capture guard before further feature work. Last green #1991. This documentation package makes no runtime changes.

## GitHub preview recovery — November 2026
- The workspace initially matched the authoritative consolidated `BauRP/project-resurrector/main` commit `b545c974096004bfd6412789c9b541353df97df8`, including all 399 GitHub blobs; no import or component replacement was needed.
- The resumed workspace matched its next GitHub commit `56cc5f0e92ac8c87efb8d4f620d6be9e09165c68` and tree `854bb6b4dcc5349a1a5f6777a9d6f9e1060cb62f`.
- `CameraWorkspace` and `CameraTab` both subscribe to the shared diagnostic capture gate with a server-snapshot callback. The getter returns the existing cached revision; subscriptions, native handoff checks, and stale-owner protection are unchanged. Missing callbacks previously caused the preview to abandon server rendering.
- `src/lib/camera-server-render.test.tsx` renders both real camera subscribers through the real store provider to catch this startup regression. Full recovery evidence and browser/native limitations are in `docs/GITHUB_PREVIEW_RECOVERY.md`.

This document describes the codebase as it currently exists. Every statement is derived from the source files listed in Section 6. When a feature is visual-only, simulated, or stored-but-not-applied, this is stated explicitly so the document never overstates what the code does.

---

## 1. Application Overview & Global Purpose

### 1.1 What it is
MULTI-CAM POV ("MultiCam Studio") is an offline-first, phone-first multi-camera recording and editing studio. One phone acts as the **Director (host)**; any number of other phones act as **Cameras (slaves)**. The Director starts and stops recording on every connected camera at the same moment. Each device records locally, stores clips on-device, and the user assembles them in a built-in single-timeline editor, then exports an edit list / project package.

### 1.2 Problem solved & audience
- **Problem:** Shooting a multi-angle video (interview, podcast, event, sport, vlog) normally requires several cameras, a switcher, a network and desktop editing software. Starting recordings on several phones by hand makes them drift out of sync.
- **Solution:** A serverless peer-to-peer link (no internet, no account, no server) that triggers recording on all phones at once, plus on-device capture tools (manual ISO / shutter / white balance, LOG-style profiles, teleprompter, grids) and an on-device editor.
- **Audience:** Solo creators, small crews, podcasters, interviewers, students and event shooters who own several phones and want pro-style control without cloud services. The interface language defaults to Russian and is available in 17 languages.

### 1.3 High-level lifecycle (launch → result)
1. The web app (TanStack Start / React 19) loads — in a browser or inside the Capacitor Android APK.
2. `MulticamApp` mounts the global store; because `capMatrix` is `null`, the **SplashScreen** covers the app and runs `probeDevice()`: real permission prompts, rear-camera probe, front-camera probe, codec/microphone/native capability probe.
3. The resulting **Capability Matrix** is written to the store and to localStorage; the splash disappears and the **Camera** tab is shown.
4. The user optionally connects devices via **Connect** (numeric ID for same-device tabs, or QR codes for separate phones over WebRTC).
5. The Director presses **Record**; a `record` message is broadcast; every Camera's recorder starts. Pressing again stops them all. Each device saves its clip to IndexedDB.
6. In the **Editor** tab clips appear in the Media Library; the user places them on the timeline, cuts, deletes, adds transitions, color-corrects, adds text / subtitle placeholders, previews playback.
7. **Export** produces downloadable files: a render manifest JSON, an EDL, an XML and a ZIP project backup.

---

## 2. Complete Application Workflow (0 → 100 %)

### 2.1 Boot & routing
- `src/routes/__root.tsx` renders the HTML shell (`RootShell`) with `<HeadContent/>`, the stylesheet, viewport meta `width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover`, and wraps every route in `QueryClientProvider`. It defines a 404 page (`NotFoundComponent`, "Go home" link) and an error page (`ErrorComponent`, "Try again" → `router.invalidate()` + `reset()`, "Go home" → `/`), reporting errors via `reportLovableError`.
- `src/routes/index.tsx` is the only content route (`/`) with its own `head()` (title "MULTI-CAM POV — Offline Multicam Production") and renders `<MulticamApp/>`.
- `src/router.tsx` creates the router with a `QueryClient` in context and scroll restoration.

### 2.2 Store hydration
`MulticamStoreProvider` starts from `defaults`, then in an effect reads localStorage key **`multicam-pov-state-native`** and merges it. Any later change of the persisted fields writes them back (see 4.2). Failures (restricted WebView) are swallowed silently; state then lives only in memory.

### 2.3 Startup capability probe (SplashScreen)
`SplashScreen` calls `probeDevice(onStage)` once; stage text and a spring-animated progress bar update in real time. The duration equals the real execution time — no artificial delay.

| Stage index | Text shown | Progress | Work performed |
|---|---|---|---|
| 0 | «Запрос разрешений...» | 5 % | `getUserMedia({video, audio})`; on failure tries video-only and audio-only separately. `navigator.storage.persist()` + `estimate()`. Results in `permissions.camera/microphone/storage` (`granted`, `denied`, `granted-temporary`, `prompt`, `unavailable`). |
| 1 | «Проверяю основную камеру...» | 30 % | `probeCamera("environment")` (exact facing; falls back to any camera). Reads `track.getCapabilities()`: max width/height/fps, supported resolutions among 720p/1080p/4K, fps among 24/30/60, ranges for `iso`, `exposureTime`, `focusDistance`, `colorTemperature`, `zoom`, manual WB support, torch. Stream is stopped immediately. |
| 2 | «Проверяю фронтальную камеру...» | 60 % | `probeCamera("user")` (no fallback). If its `deviceId` equals the rear one, front is marked unavailable. |
| 3 | «Проверяю все функции, кодеки и системные возможности...» | 80 → 100 % | `enumerateDevices()` (microphone count); `MediaRecorder.isTypeSupported` for VP8/VP9/AV1/H.264; if native, `MultiCamNative.getCapabilities()` merges Camera2 high-speed fps lists and ISO ranges. |

The matrix is saved to localStorage **`multicam-capability-matrix`** and passed to `onDone` → `set({ capMatrix })`. `ready` (`capMatrix !== null`) becomes true and the splash unmounts. If permissions are denied the probe still completes; cameras are marked unavailable and the Camera tab shows the simulated feed.

### 2.4 Camera tab steady state
- Opens a `getUserMedia` stream for the current facing (`environment`/`user`) and selected microphone. Success → `cameraState = "live"` and `<video>` shows the feed; failure → `"simulated"` and an animated gradient "simulated feed" with a horizon line is shown.
- Every 5 s `mesh.sendTelemetry()` gathers this device's battery % and free storage MB (shown in the HUD battery chip and sent to peers).
- Leaving the Camera tab resets `cleanFrame` to `false`.

### 2.5 Connecting devices
See 3.3. Two transports:
- **By ID** — `BroadcastChannel("multicam-pov-<id>")`. Links windows/tabs of the same browser on the same device only.
- **By QR** — WebRTC data channel with no STUN/TURN (`iceServers: []`), so devices must be on the same local network. Signaling is manual: offer QR → answer QR. One offer per additional camera, unlimited count.

### 2.6 Recording
1. Director/solo presses Record → `toggleRecording()` flips `recording`, sets `recordingStartedAt = Date.now()` (or `null` on stop), resets `paused`. Ignored when `role === "slave"`.
2. `useMeshBridge` (in MulticamApp): when `role === "host"`, every change of `recording` broadcasts `{type:"record", on, at}`. On slaves, an incoming `record` message sets `recording`/`recordingStartedAt` locally.
3. CameraTab's recorder effect reacts to `recording` on every device:
   - Chooses source: raw stream, or a **canvas pipe** when the tone profile is not `standard` or mode is time-lapse (1 frame / 1000 ms) or hyperlapse (1 frame / 200 ms). The canvas applies `toneFilter(profile)` via `ctx.filter`. Lapse modes drop audio.
   - MIME: chosen codec (`codecMime`) if supported, else `video/webm;codecs=vp9,opus`, else `video/webm`.
   - `MediaRecorder.start(1000)` collects 1-second chunks.
   - On stop: blob is written to IndexedDB database **`multicam-pov-media`**, store **`clips`**, record `{id:"clip-<ts>", createdAt, camera: activeCamera, mode, profile, playbackRate, blob}`; then `window` event **`multicam-clips-changed`** is dispatched.
4. Pause/Resume toggles `paused` → `recorder.pause()` / `resume()` (same file).
5. Slow-mo 120/240 modes are selectable only when the capability matrix reports high-speed support; the browser recorder itself records at the stream's frame rate. Native `startHighSpeedRecording` / `stopHighSpeedRecording` exist in the plugin bridge but are not called by the UI.

### 2.7 Editing
`EditorPro` loads every clip from IndexedDB (`readClips`), sorts by `createdAt`, analyses each (`analyse`: object URL, duration via a hidden `<video>`, waveform peaks via `OfflineAudioContext.decodeAudioData`, 20 peaks per second). It reloads on `multicam-clips-changed`. Clips are **not** placed automatically: the user taps them in the Media Library. Timeline state is local and not persisted — leaving the Editor tab clears the timeline (clips stay in storage).

### 2.8 Export
Header **Export** opens the Export drawer. "Render offline" runs a progress bar (≈ +9 % every 160 ms) and then downloads `multicam-render-manifest.json` containing the export config — it does not encode a video file. EDL / XML / ZIP buttons download project metadata (see 3.5).

### 2.9 State handling summary
| Situation | Behaviour |
|---|---|
| Loading | Splash screen with stage text; Editor shows «Загрузка клипов…» in the preview while analysing. |
| Camera denied / absent | Simulated feed, "SIM" chip, switch-camera button disabled if the other camera is unavailable. |
| Unsupported setting | Chip greyed (opacity 35 %) with «· Не поддерживается»; tapping shows a 3.5 s warning banner. |
| Constraint rejected by hardware | `applyConstraints` failure → warning banner «Этот режим: не поддерживается …». |
| QR decode / wrong code | «scanError» text in red; phase returns to show/idle. |
| QR scanner camera blocked | «cameraBlocked» warning box instead of the viewfinder. |
| Import of non-media file | «Поддерживаются только видео и аудио файлы». |
| IndexedDB write failure on import | «Не удалось сохранить файл в хранилище». |
| Invalid transition drop | «Отпустите переход на стыке двух видеоклипов» / «Отпустите переход точно между двумя соседними видеоклипами». |
| Peer silent > 12 s | Removed from peer list automatically. |
| Runtime error | Root ErrorComponent with "Try again" / "Go home". |
| Unknown URL | Root 404 page. |

---

## 3. Micro-Level UI/UX & Component Dictionary

Notation: **State** = `useMulticamStore` global field; **local** = component `useState`.

### 3.1 App shell (`MulticamApp.tsx`)
Layout: `.app-stage` (black, full-screen, centring) → `.app-shell` (9:16, `100dvh` high, width `min(100vw, 100dvh·9/16)`) → `.app-scroll` (scrolls; on the Camera tab becomes a non-scrolling flex column).

| Element | Location | Trigger | Function | Effect |
|---|---|---|---|---|
| App title "MULTI-CAM POV" | Header left | — | — | Static label. |
| **Export** pill (download icon) | Header right; visible only on Editor tab | tap | `set({ exportOpen: true })` | Opens Export drawer (3.5.5). |
| **Connect** pill (link icon) | Header right | tap | local `setConnectOpen(true)` | Opens ConnectModal. Label: "Connect" when solo; otherwise "`<ROLE>` · `<peer count>`" plus a dot (green when ≥ 1 peer, amber when 0). |
| Bottom nav: **Camera** | Bottom floating bar, slot 1 | tap | `setTab("camera")` | Switches tab; animated active indicator (`layoutId="nav-active"`). |
| Bottom nav: **Editor** | slot 2 | tap | `setTab("editor")` | Same. |
| Bottom nav: **Settings** | slot 3 | tap | `setTab("settings")` | Same. |
| Header + bottom nav | — | `cleanFrame && tab==="camera"` | — | Both hidden in Clean Frame mode. |
| Tab transition | Content | tab change | framer-motion `AnimatePresence mode="wait"` | 180 ms fade/slide. |
| Document direction | `<html>` | language change | effect | `dir="rtl"` for Arabic, else `ltr`; `lang` = language code. |

Nav labels come from a per-language table (kk, pt, es, fr, ar, zh, ko, ja, de, it, tr, pl, hi, vi, id) or `t("camera"|"editor"|"settings")` for en/ru.

### 3.2 Splash screen (`SplashScreen.tsx`)
No interactive controls. Shows title, progress bar (`motion.div` width = progress %), and the live stage text (`aria-live="polite"`). Covers the shell at `z-[100]` until the matrix is ready.

### 3.3 Connect modal (`ConnectModal.tsx`)
Full-screen dimmed overlay (`z-[60]`); tapping the backdrop closes it; tapping the panel does not.

#### 3.3.1 Header row
| Control | Visible | Effect |
|---|---|---|
| **Back** (chevron) | Steps "id" / "qr" | local `setStep("choose")`. |
| Title | Always | «How would you like to connect?» / «By custom number (ID)» / «By QR code». |
| **Close** (X) | Always | `onClose()` → modal unmounts. |

#### 3.3.2 Step "choose"
| Control | Effect |
|---|---|
| **By custom number (ID)** card (# icon) | `setStep("id")`. |
| **By QR code** card (QR icon) | `setStep("qr")`. |
| Peers box | Shown when `role !== "solo"`: "Peers · N", each peer's name and latency (ms) or «No peers». |
| **Leave session** | `mesh.leave()` (sends `bye`, closes BroadcastChannel, data channels and pending connection, clears peers) then `set({ role: "solo", sessionCode: "POV-842" })`. |

#### 3.3.3 Role switch (shared by ID and QR flows)
Segmented control: **I am the director** / **I am a camera** → local `host` boolean. In the QR flow switching also resets `phase` to `idle` and clears the QR image.

#### 3.3.4 ID flow
| Control | Role | Trigger | Effect |
|---|---|---|---|
| **Create session** | Director | tap | Random 6-digit ID; `mesh.joinLocal(id)`; `set({ role:"host", sessionCode:id })`. Replaced by the big Session ID display and "Connected: N" / "Waiting…". |
| Session ID input | Camera | typing | Non-digits stripped; numeric keyboard. |
| **Join** | Camera | tap (disabled if < 3 digits) | Validates `^\d{3,12}$`; `mesh.joinLocal(value)`; `set({ role:"slave", sessionCode:value })`. Status line then shows "Connected · ID" or "Waiting…". |
| Note text | Both | — | Explains ID pairing is same-device only; use QR for separate phones. |

#### 3.3.5 QR flow (WebRTC)
Local state: `phase` = `idle | busy | show | scan | done`, `qr` (data URL), `code`, `addresses`, `error`, `paste`.

| Control | Phase / role | Effect |
|---|---|---|
| **Create session** (QR icon) | idle, Director | `makeOffer()`: keeps current session code if already host, else new `POV-xxx`; `set({role:"host", sessionCode})`; `mesh.createOffer()` (new RTCPeerConnection, data channel "pov", waits ≤ 2.5 s for ICE); renders offer as QR (`qrcode`, error level L, 480 px); phase → show. |
| Scanner | idle, Camera | Opens rear camera, decodes frames with `jsQR` every animation frame; first hit calls `handleCode` → `mesh.answerOffer()`; sets `role:"slave"` and the director's session code; shows answer QR. |
| QR image + "Address: ip:port …" | show | Displays up to 3 ICE candidate addresses parsed from the SDP. |
| **"<N> B · copy"** link | show | Copies the raw code to the clipboard (for paste-based pairing). |
| **Scan reply** | show, Director | phase → scan (opens Scanner for the camera's answer). |
| "Waiting…" | show, Camera | Turns into done automatically once a peer appears. |
| Scanner (step 2) | scan, Director | Decoded answer → `mesh.acceptAnswer()`; phase → done. |
| Paste field + **Apply** | idle or scan | Manual code entry; Apply (disabled when empty) runs `handleCode(paste)`. |
| "Connected · N devices" | done | Success message. |
| **Add camera** | done, Director | Runs `makeOffer()` again for one more camera. |
| Error text | any | «scanError» when the code is not an offer/answer or decoding fails. |

### 3.4 Camera tab (`CameraTab.tsx`)
Fixed full-height screen, no page scroll. Layers top-to-bottom: viewfinder, overlays, HUD bar, HUD micro-slider panel, peer cards, settings sheet, bottom dock, ProTip popover.

#### 3.4.1 Viewfinder & overlays
| Element | Condition | Behaviour |
|---|---|---|
| Live `<video>` | `cameraState==="live"` | `object-cover`; horizontal stretch `scale-x-[1.33]`/`[1.55]` for anamorphic; CSS filter = tone profile preview + `contrast(1 + distortion/300)` + `saturate(1.18)` when `selectedLut !== "Neutral"` + white-balance tint (sepia below 5600 K, hue-rotate above). |
| Simulated feed | otherwise | Animated gradient with horizon line. |
| Tally frame | recording and not Clean Frame | Pulsing red frame (`.tally-frame`). |
| Dual-camera PiP | `dualCamera` | Small 3:4 window top-right showing the simulated feed (visual only). |
| Focus peaking | `focusPeaking` | Decorative striped screen-blend overlay (does not analyse the image). |
| Zebras | `zebras` | Diagonal stripe overlay at 30 % (decorative, not exposure-based). |
| Grid | `grid !== "off"` | `grid-thirds` / `grid-cross` / `grid-golden` / `grid-level` overlay. |
| Tracking box "FACE 01" | `tracking` | Animated looping rectangle (visual guide; no face detection). |
| Teleprompter | `teleprompter` and non-empty text | Masked text scrolling upward; font size `teleprompterSize` px; loop duration `max(4, 60 − teleprompterSpeed)` s. |
All overlays are hidden in Clean Frame mode.

#### 3.4.2 HUD status bar (top, horizontal scroll)
| Control | Trigger | Function | Effect |
|---|---|---|---|
| LIVE/SIM chip | — | — | Green dot + "LIVE" or amber dot + "SIM". |
| **Shutter chip** ("1/48s") | tap | `toggleHud("shutter")` | Opens/closes the shutter micro-slider. |
| **ISO chip** ("ISO A" / value) | tap | `toggleHud("iso")` | Opens ISO slider; dimmed if camera lacks ISO range. |
| **WB chip** ("WB A" / "5600K") | tap | `toggleHud("wb")` | Opens white-balance slider. |
| **Grid chip** ("#Трети") | tap | `toggleHud("grid")` | Opens grid chooser. |
| Battery chip | — | — | This device battery % from telemetry or "–". |
| **Clean Frame** (eye / eye-off) | tap | `setHud(null); setSheet(false); set({cleanFrame:!clean})` | Hides everything except feed, record button and this icon (shown at 60 % opacity). Tap again to restore. |
| Help "?" next to Clean Frame | tap | HelpDot `cleanFrame` | Help modal. |

#### 3.4.3 HUD micro-slider panel (appears below the bar)
| Panel | Control | Range | Effect |
|---|---|---|---|
| Shutter | Label (long-press 500 ms → ProTip "shutter"), "?" help, slider | index 0–5 over 1/24, 1/48, 1/60, 1/120, 1/250, 1/500 | `set({shutter})`; effect pushes `exposureMode:"manual", exposureTime = (n/d)·10000` to the track if supported. |
| ISO | Unsupported message «ISO · Не поддерживается» when capability is missing; otherwise slider | 50–3200 step 50 | `set({capture.iso, isoLock:true})`; effect pushes `iso` with manual exposure. |
| ISO | **Авто** button | — | `capture.iso = null`, `isoLock = false`. |
| WB | Unsupported note «Баланс белого · Не поддерживается (только предпросмотр)» if no WB support (slider still shown, preview tint only) | 2500–8000 K step 100 | `set({wbKelvin, wbLock:true})`; pushes `whiteBalanceMode:"manual", colorTemperature`. |
| WB | **Авто** | — | `wbKelvin = null`, `wbLock = false`; pushes `whiteBalanceMode:"continuous"`. |
| Grid | Buttons Выкл / Трети / Крест / Золотое / Уровень + "?" | — | `set({grid: "off"|"thirds"|"cross"|"golden"|"level"})`. |

#### 3.4.4 Peer camera cards
Visible only when ≥ 1 peer is connected (above the dock). One card per peer: "CAM n · name", red dot when recording / green when idle, battery %, free MB, latency ms. **Tap** → `set({ activeCamera: n })` (ring highlight). `activeCamera` is stored in new clips' `camera` field and determines their default timeline lane.

#### 3.4.5 Bottom dock
| Control | Position | Trigger | Function | Effect |
|---|---|---|---|---|
| Timer | Above buttons | — | `formatTime(elapsed)` | `MM:SS.d`, updated every 100 ms; red while recording. |
| Status line | Under timer | — | — | «Controlled by Host» (slave) / «Пауза» / «Recording» / "`ROLE` · `sessionCode`". |
| **Switch camera** | Left | tap | `set({facing: rear↔front, capture.iso/focus/exposure=null, wbKelvin=null})` | Restarts stream with the other camera; disabled when the matrix says the other camera is unavailable. |
| **Parameters** (sliders icon) | Left | tap | `setHud(null); setSheet(!sheet)` | Opens/closes the settings sheet; highlighted while open. |
| **Record** (big circle) | Centre | tap | `toggleRecording()` | Start/stop (2.6). For slaves: disabled, shows a padlock. Scale-down tap animation. |
| **Pause / Resume** | Right | tap (enabled only while recording) | `set({paused:!paused})` | Pauses/resumes MediaRecorder. |
| **Add marker** | Right | tap | `addMarker()` | Appends `{id, time, label:"Marker N"}`; time = seconds since recording start, or `playhead` when not recording. Markers are persisted. |

#### 3.4.6 Settings sheet (scrolling panel with accordions)
Each accordion header (`Accordion`) is a button toggling local `open` with a rotating chevron and an optional "?" HelpDot.

**A. Инструменты кадра (Frame tools)** — open by default. Hint text "Hold any pro control for help".
| Control | Short tap | Long press (500 ms, vibrates 15 ms) | Help |
|---|---|---|---|
| **Peak** | toggle `focusPeaking` | ProTip "focusPeaking" | `peak` |
| **Zebra** | toggle `zebras` | ProTip "zebras" | `zebra` |
| **WB** (lock) | toggle `wbLock` | ProTip "wbLock" | `wb` |
| **ISO** (lock) | toggle `isoLock` | ProTip "isoLock" | `iso` |
| **Track** | toggle `tracking` | — | `track` |
| **Dual** | toggle `dualCamera` | — | `dual` |

**B. Объектив (Lens)**
| Control | Effect |
|---|---|
| Anamorphic label (long-press → ProTip) + "?" | Help / tip. |
| **Выкл / 1.33x / 1.55x** | `set({anamorphic})` → preview horizontal stretch. |
| Lens correction slider (label long-press → ProTip "distortion") | −50…50 → `distortion` → preview contrast adjustment. |
| **Hold screen lock** button | Pointer down → `touchLocked:true`; pointer up/leave → `false`. Highlighted while held. "?" help `holdLock`. |

**C. Teleprompter** (`TeleprompterControls`, also reused in Editor)
| Control | Effect |
|---|---|
| Teleprompter switch | `teleprompter` on/off. |
| Text textarea («Текст для суфлёра») | `teleprompterText` (persisted). |
| Scroll speed slider 10–55 | `teleprompterSpeed` (persisted). |
| Font size slider 14–48 | `teleprompterSize` (persisted). |

**D. Профессиональная съёмка (Pro capture)** → `CaptureProPanel` (3.4.7).

#### 3.4.7 Capture Pro panel (`CaptureProPanel.tsx`)
On mount / stream change: reads track capabilities, merges native high-speed fps, lists microphones, starts an `AudioContext` analyser for meters, polls dropped frames and native thermal status every 2 s.

Each option chip: active = filled primary; supported = normal; unsupported = 35 % opacity with «· Не поддерживается». Tapping an unsupported chip shows the warning «<name>: не поддерживается основной/фронтальной камерой — выбор заблокирован…» for 3.5 s.

| Row | Options | Support rule | Effect on tap |
|---|---|---|---|
| Разрешение | 720p, 1080p, 4K | In matrix and within track max size | `applyTrack({resolution})` → `applyConstraints` width/height ideal. |
| Кадры/с | 24, 30, 60 | In matrix and ≤ track max fps | `applyTrack({fps})` → frameRate ideal. |
| Кодек | VP8, VP9, AV1, H.264 | In matrix codecs and `MediaRecorder.isTypeSupported` | `capture.codec` (used by next recording). |
| Режим | Обычный, Slow‑mo 120, Slow‑mo 240, Time‑lapse, Hyperlapse | Slow-mo needs high-speed list or max fps ≥ 120/240; all blocked while recording | `capture.mode`. |
| Профиль | Стандарт, LOG, FLAT, Direct Log | Always | `capture.profile`; preview filter and canvas-pipe recording filter. |
| ISO (manual) | slider within capability range | Range from matrix/track, else «Не поддерживается» | Value button toggles **Авто** ↔ min value; slider disabled in Auto; `applyTrack({iso})`. |
| Выдержка (экспозиция) | slider | same | `applyTrack({exposure})` → `exposureTime`. |
| Фокус | slider, step 0.01 | same | `applyTrack({focus})` → `focusMode:"manual", focusDistance`. |
| Микрофон | dropdown «По умолчанию» + detected inputs | — | `capture.micId` → stream restarts with that device; on native also `setPreferredAudioInput`. |
| VU / PPM meters | — | needs audio track | RMS (green bar) and decaying peak (red marker), −60…0 dB scale, ~16 Hz refresh. |
| Dropped frames | — | `getVideoPlaybackQuality` | Count, amber when > 0. |
| Thermal | — | native only | «Норма / Слабый нагрев / … / Отключение · °C»; browser shows «Недоступно в браузере». |

#### 3.4.8 ProTip popover & long-press (`ProTip.tsx`)
`useLongPress(onLong, onTap)` — pointer-down starts a 500 ms timer; firing vibrates and calls `onLong`; release before that calls `onTap`. Context menu suppressed. `ProTipPopover` shows title/body from `tip(key)` (i18n); tapping outside or **Close (X)** closes it. Keys: focusPeaking, zebras, wbLock, isoLock, shutter, anamorphic, distortion.

#### 3.4.9 Help system (`Help.tsx`)
`HelpDot id` renders a "?" button next to sections and parameters (only if `HELP[id]` exists). Tap → portal modal (`z-[200]`) with Russian title and explanation; close via X or backdrop. Pointer-down propagation is stopped so it never toggles the parent control. The `HELP` dictionary covers: frameTools, peak, zebra, wb, iso, track, dual, lens, anamorphic, distortion, holdLock, teleprompter, promptText, promptSpeed, promptSize, pro, resolution, fps, codec, mode, profile, manualIso, exposure, focus, mic, meters, shutter, wbKelvin, grid, cleanFrame, switchCam, timeline, cut, delete, add, loop, color, audio, export, inspector, language, network, cache, hwaccel, deEsser, autoGain, chromaTol, chromaSmooth, transitions, and the 13 color keys (cTemperature … cGamma).

### 3.5 Editor tab (`EditorTab.tsx` + `EditorPro.tsx`)

#### 3.5.1 Preview monitor
| Element | Trigger | Effect |
|---|---|---|
| Preview area (16:9) | tap | `setEditing(null)` (closes text editor). |
| Active clip video | — | Topmost-priority (lowest track number) un-muted video clip under the playhead; seeks when drift > 0.04 s; reverse plays `out − local`. Style: SVG color-correction filter + Look filter + transition filter; opacity; `translateX(posX%) scale(scale%)`. Muted unless an audio source is active. |
| Empty state | — | «Загрузка клипов…» while loading, else "00:00.00". |
| Overlays (text / subtitles) | press-drag | Moves overlay (x/y clamped 2–98 %). Tap without moving opens the text editor. |
| Timecode badge | — | `MM:SS.ss` of the playhead. |
| **Pin monitor** (pin icon, top-right) | tap | Toggles `pinMon`: monitor becomes sticky under the app header while scrolling. |

#### 3.5.2 Transport bar
| Button | Effect |
|---|---|
| **Повтор (Loop)** | Toggle `loop`; at the end playback jumps back to the first clip start. |
| **В начало** | Stop and set playhead to first clip start. |
| **Кадр назад** | Playhead − 1/30 s (not before first clip). |
| **Play / Pause** | Toggle `playing`; if playhead is at end or before first clip it restarts from the first clip. Playback advances via `requestAnimationFrame`. |
| **Кадр вперёд** | Playhead + 1/30 s (not past end). |
| **Уменьшить масштаб** | `zoom / 1.5` (min 8 px/s). |
| **Увеличить масштаб** | `zoom × 1.5` (max 600 px/s). |

#### 3.5.3 Timeline
- Width = `56 + total·zoom + 40` px; total = max(10 s, last clip end). Horizontally scrollable.
- **Pin timeline** button (top-left): toggles `pinTl` — sticky under header (and under the monitor if pinned).
- **Ruler**: tap/press → playhead moves to that time. Second ticks (every 5 s when zoom < 20).
- **Lanes**: `vTracks` video lanes (CAM 1…n) then `aTracks` audio lanes (A1…n), each 44 px high.
- **Lane mute button** (camera / speaker icon): toggles `muted[laneKey]`; muted video lanes are skipped for preview, muted audio lanes silence playback; clips dim to 40 %.
- **Clip block**: shows waveform from peaks (reversed when reverse is on), "N×" speed label and "⟲" reverse mark.
  - Tap → select (`selected`), opens Inspector.
  - Hold 450 ms without moving → select with 30 ms vibration.
  - Drag (> 6 px) → move horizontally (start ≥ 0) and vertically between lanes of the same kind (snaps per 44 px).
- **Transition diamond** on a cut point: tap → selects that transition (`selTr`).
- Tapping empty timeline → clears clip and transition selection.
- **Red playhead line** at the current time.
- Caption under timeline: "Таймлайн · N видео · M аудио" + help.
- **Keyboard**: Delete / Backspace (outside inputs) deletes the selected transition or ripple-deletes the selected clip.

#### 3.5.4 Tool buttons
| Button | Enabled | Effect |
|---|---|---|
| **Разрезать** | always | Splits the selected clip (or every clip if none selected) under the playhead into two clips at that point. |
| **Удалить** | clip or transition selected | Removes selected transition; otherwise ripple-delete: removes the clip and shifts later clips on the same lane left by its length. |
| **Добавить ▾** | always | Toggles the Add menu. |
| ↳ **Добавить** (file) | menu | Opens file picker (`video/*,audio/*`); file saved to IndexedDB as `import-<ts>` with kind and name; added to the selected clip's lane if same kind, else lane 1. |
| ↳ **Добавить видео дорожку** | menu | `vTracks + 1`. |
| ↳ **Добавить аудио дорожку** | menu | `aTracks + 1`. |
| **Отделить звук** | selected clip is video | Creates an audio copy of the clip on the first free audio lane (creating a new lane if needed); ignored if already detached. |
| **Создать офлайн‑субтитры / Анализ звука… / Скрыть субтитры** | there are clips | Off → detects loud segments (≥ 25 % of max peak, ≥ 0.4 s) and creates subtitle overlay blocks with placeholder text «Реплика N» at the bottom; On → removes all subtitle overlays. No speech recognition is performed. |
| **Текст** | always | Adds a text overlay «Ваш текст» lasting 4 s from the playhead and opens its editor. |
| **Телесуфлёр** | always | Toggles inline TeleprompterControls (same global teleprompter state as the Camera tab). |
| Media Library chips | when media exist | Tap → appends the clip at the end of its lane (lane = clip camera number, clamped to existing lanes). Label: name or "CAM n · #k" / "An · #k" and duration. |
| Error line | — | Import errors. |

#### 3.5.5 Inspector (selected clip)
| Control | Effect |
|---|---|
| Title "Инспектор · CAM n / An" + help | — |
| **Снять выделение (X)** | Deselect. |
| Speed buttons **0.25× 0.5× 1× 1.5× 2× 4×** | `speed` → clip length on timeline = (out − in) / speed; preview playback position scales. |
| **⟲ Реверс** | Toggle `reverse`. |
| Look dropdown | Без цвета, Тёплый, Холодный, Ч/Б, Кино, Яркий, LOG → Rec709 (CSS filters). |
| Масштаб slider 50–200 | `scale`. |
| Позиция X slider −50…50 | `posX`. |
| Прозрачность slider 0–100 | `opacity`. |

#### 3.5.6 Text / subtitle editor (floating panel)
| Control | Effect |
|---|---|
| Title «Текст» or «Стиль субтитров»; **Закрыть (X)** | Close. |
| Text input | Edits only this overlay's text. |
| 4 **Aa** font buttons (system-ui, Georgia, monospace, Impact) | Font; for subtitles applied to all subtitle blocks. |
| Color picker | Text color (all subtitles when editing a subtitle). |
| **Подложка** checkbox | Semi-transparent black background. |
| Size slider 10–48 | Font size. |
| **Удалить** | Removes this overlay. |

#### 3.5.7 Accordions under the editor
**Переходы (Transitions)**
- Category buttons: **Базовые** (Растворение, Затемнение, Вспышка), **Движение** (Сдвиг, Шторка, Зум), **Эффекты** (Размытие, Глитч, Вращение).
- Transition tiles: press and drag; a floating label follows the finger; drop on a video lane at the join of two adjacent clips (gap < 0.15 s, within max(1 s, 30 px) of the join). Duration = min(1 s, both clip lengths). Replaces an existing transition on the same pair and selects the new one. Invalid drops show a warning.
- Preview effect computed live: dissolve, fade, flash (brightness), slide, wipe (clip-path), zoom, blur, glitch, spin.

**Цвет (Color)** — requires a selected video clip (otherwise hint text).
- 13 sliders −100…100 each with help: Температура, Оттенок, Вибрация, Насыщение, Воздействие, Яркость, Контрастность, Светлые участки, Тень, Белый, Черный, Тон, Гамма. Rendered through an SVG filter (`feColorMatrix` RGB gain, saturate, hueRotate + `feComponentTransfer` tone-curve table).
- **Сбросить цвет клипа** → all values 0.
- **Chroma panel** (from EditorTab): Chroma color picker → `chromaColor`; switch → `chromaEnabled`; Tolerance 0–100 → `chromaTolerance`; Smoothness 0–100 → `chromaSmoothness`. These values are stored in global state; the preview does not currently key out the color.

**Звук (Audio)** (from EditorTab)
- 10-band EQ vertical sliders (31 Hz … 16 kHz), −12…+12 dB → `setEqBand(i, v)`.
- **De-esser** switch → `deEsser`; **Auto gain −14 LUFS** switch → `autoGain`; **Noise** slider 0–100 → `noiseReduction`.
- These values are stored in global state; no audio processing graph applies them to playback.

#### 3.5.8 Export drawer (`ExportDrawer` in EditorTab)
Slides in from the right, full-screen.
| Control | Effect |
|---|---|
| **Close (X)** | `exportOpen = false`. |
| **4K Cinema** | Preset: 21:9, 4K, 24 fps, H.265/HEVC, 80 Mbps, FLAC, 96 kHz, 320 kbps. |
| **Reels 60** | 9:16, 1080p, 60 fps, H.264, 20 Mbps, AAC, 48 kHz, 256 kbps. |
| **Fast Draft** | 16:9, 720p, 30 fps, H.264, 5 Mbps, AAC, 44.1 kHz, 128 kbps. |
| Aspect dropdown | 16:9, 9:16, 1:1, 21:9. |
| Resolution | 360p, 720p, 1080p, 2K, 4K. |
| FPS | 24, 25, 30, 48, 50, 60. |
| Video codec | H.264, H.265/HEVC, VP9, AV1. |
| Audio codec | AAC, MP3, Opus, FLAC, WAV. |
| Sample rate | 22.05, 44.1, 48, 96 kHz. |
| Bitrate slider | 1.5–120 Mbps step 0.5. |
| Audio bitrate slider | 64–320 kbps. |
| Progress bar | Visible when `exportProgress > 0`. |
| **Render offline** | Simulated progress to 100 %, then downloads `multicam-render-manifest.json` (status, fallback MIME, config). |
| **EDL** | Downloads `multicam.edl` — one line per store `cut`: `n AX V C <time> CAM<n>`. |
| **XML** | Downloads `multicam.xml` — `<project><cut time camera/>…</project>`. |
| **ZIP** | `downloadProjectZip` → `multicam-pov-YYYY-MM-DD.zip` with `project.json` (markers, cuts, subtitles, LUT, export config) and `README.txt`. |
The export config is persisted. Note: store `cuts` are created only by `switchCamera()`, which no UI currently calls, so EDL/XML are empty unless cuts were restored from storage.

### 3.6 Settings tab (`SettingsTab.tsx`)
Page title and section headings are localized via its own copy table (17 languages; English fallback).

| Section | Control | Effect |
|---|---|---|
| Language (+ help) | Dropdown: English, Русский, Қазақ тілі, Português, Español, Français, العربية, 中文, 한국어, 日本語, Deutsch, Italiano, Türkçe, Polski, हिन्दी, Tiếng Việt, Bahasa Indonesia | `set({language})` (persisted); RTL for Arabic. |
| Mesh diagnostics (+ help) | Stats grid | LATENCY (ms), STATUS (LOCAL / OFFLINE from `navigator.onLine`), BANDWIDTH (Mb/s). |
| | Mesh nodes line | "Mesh nodes · peers+1 · `mesh.localId` or `sessionCode`". |
| | **Run test / Testing…** | `diagnose()`: gzip-compresses a 4 MB buffer to benchmark local throughput (`32 / seconds` → "Mb/s"), averages peer latencies, stores in `diagnostics`. It does not measure network transfer. |
| Storage & cache (+ help) | Offline cache line | Shows `cacheMB` (from `navigator.storage.estimate().usage` on mount) · IndexedDB. |
| | **Clear cache** | `indexedDB.deleteDatabase("multicam-pov-media")` (all clips deleted) and `cacheMB = 0`. No confirmation. |
| Render engine (+ help) | **Hardware acceleration** switch | `hardwareAcceleration` (persisted flag; not read by any renderer). |
| | **Reset project** row | `resetProject()`: markers, cuts, subtitles, playhead, duration=62, activeCamera=1, playing=false, recording=false, exportProgress=0. |
| (no title) | **Privacy Policy** row | Opens full-screen privacy overlay. |
| Privacy overlay | **Close (X)** | Closes. Body is currently an empty dashed placeholder box (no policy text yet). |

---

## 4. Core Architecture, Tech Stack & Data Flow

### 4.1 Tech stack
| Layer | Technology |
|---|---|
| Framework | TanStack Start v1 (React 19, SSR-capable), TanStack Router file routes, Vite 7 |
| Data/query | @tanstack/react-query (root provider; app state uses its own context store) |
| Styling | Tailwind CSS v4 via `src/styles.css` (oklch tokens, `@utility glass-panel`, custom classes `.app-stage`, `.app-shell`, `.bottom-nav`, `.app-header`, `.hud-chip`, `.record-shutter`, `.simulated-feed`, `.tally-frame`, `.focus-peaking`, `.zebra-overlay`, `.grid-*`, `.teleprompter-mask`, `.segmented`, `.vertical-slider`, `.connect-pill`, `.settings-item`, `.setting-row`, `.camera-frame`, `.scrollbar-none`); global `touch-action: manipulation`, `user-select: none` (text inputs re-enabled) and safe-area insets |
| UI kit | shadcn/ui on Radix (Button, Slider, Switch used), lucide-react icons, framer-motion animations |
| P2P | WebRTC `RTCPeerConnection` data channels, `BroadcastChannel` |
| QR | `qrcode` (generate), `jsqr` (decode) |
| Storage | localStorage, IndexedDB, Storage API |
| Media | `getUserMedia`, `MediaRecorder`, Canvas `captureStream`, Web Audio (`AudioContext`, `OfflineAudioContext`), SVG filters |
| Files | `jszip`, Blob downloads |
| Native | Capacitor 8 (`@capacitor/core`, `@capacitor/android`), custom Java plugin |
| Ads | None — the app contains no ad SDKs or ad UI |

### 4.2 Global state (`src/lib/multicam-store.tsx`)
React Context store, kept as a single instance across hot reloads via `globalThis.__multicamStoreCtx`. `useMulticamStore()` returns the whole store; `useMulticamStore(selector)` returns a slice (re-renders still follow the context).

**Fields (defaults)**
- Navigation/session: `tab:"camera"`, `role:"solo"` (`solo|host|slave`), `sessionCode:"POV-842"`.
- Recording: `recording:false`, `recordingStartedAt:null`, `paused:false`, `activeCamera:1`.
- Project: `markers:[]`, `cuts:[]`, `subtitles:[]`, `playhead:0`, `duration:62`, `playing:false`.
- Camera aids: `focusPeaking`, `zebras`, `wbLock`, `isoLock` (false), `grid:"thirds"`, `shutter:"1/48"`, `anamorphic:"off"`, `distortion:0`, `dualCamera:false`, `tracking:true`, `touchLocked:false`, `cleanFrame:false`, `wbKelvin:null`, `facing:"rear"`, `capMatrix:null`.
- Teleprompter: `teleprompter:false`, `teleprompterText` (welcome sentence), `teleprompterSpeed:35`, `teleprompterSize:24`.
- Capture: `capture = {resolution:"1080p", fps:30, codec:"VP9", mode:"normal", profile:"standard", micId:"", iso:null, focus:null, exposure:null}`.
- Look/post: `selectedLut:"Neutral"`, `customLutName`, `transition:"Dissolve"`, `chromaEnabled:false`, `chromaColor:"#36d462"`, `chromaTolerance:35`, `chromaSmoothness:20`, `eq: 10×0`, `deEsser:false`, `noiseReduction:20`, `autoGain:true`, `aspect`, `editMode`, `speed`, `scale`, `posX`, `posY`, `opacity`.
- System: `language:"ru"`, `hardwareAcceleration:true`, `cacheMB:0`, `diagnostics:{latency:0, bandwidth:0, online:true}`.
- Export: `exportOpen:false`, `exportProgress:0`, `exportConfig = {16:9, 4K, 24, H.264, 48 Mbps, AAC, 48kHz, 256 kbps}`.

**Actions**
| Action | Behaviour |
|---|---|
| `set(patch)` | Shallow merge. |
| `setTab(tab)` | Change tab. |
| `startSession(role)` | Sets role and random `POV-xxx` (not used by current UI). |
| `toggleRecording()` | No-op for slaves; flips recording, sets/clears start time, resets pause, bumps `duration` to ≥ 68 on stop. |
| `addMarker()` | Appends marker (see 3.4.5). |
| `switchCamera(n)` | Sets `activeCamera` and appends a `cut` at `playhead` (not used by current UI). |
| `setEqBand(i, v)` | Updates one EQ band. |
| `addSubtitles()` / `updateSubtitle(id, text)` | Store-level demo subtitles (not used by current UI; the editor uses its own overlays). |
| `applyPreset(cinema|reels|draft)` | Replace `exportConfig`. |
| `resetProject()` | Restore project defaults (see 3.6). |

**Persistence** — key `multicam-pov-state-native`: `language, hardwareAcceleration, selectedLut, exportConfig, markers, cuts, subtitles, teleprompterText, teleprompterSpeed, teleprompterSize`.

### 4.3 Local state by component
- **CameraTab:** `stream`, `cameraState`, `elapsed`, `tipKey`, `hud`, `sheet`, `self` telemetry; refs `videoRef`, `recorderRef`, `chunksRef`, `pipeRef`.
- **CaptureProPanel:** `caps`, `notice`, `mics`, `level`, `dropped`, `thermal`, `peakRef`.
- **EditorPro:** `media`, `items`, `overlays`, `muted`, `zoom` (40), `t`, `playing`, `selected`, `editing`, `subState`, `loading`, `prompter`, `vTracks`, `aTracks`, `transitions`, `selTr`, `trCat`, `ghost`, `dropErr`, `pinMon`, `pinTl`, `headerH`, `monH`, `loop`, `addOpen`, `importErr`; refs for video, preview, monitor, lanes, file input, pending import. Not persisted.
- **ConnectModal:** `step`; IdFlow `host`, `value`; QrFlow `host`, `qr`, `code`, `addresses`, `phase`, `error`, `paste`; Scanner `blocked`.
- **SettingsTab:** `privacy`, `checking`.

Editor data shapes:
- `Item {id, mediaId, kind, track, start, in, out, speed, reverse, scale, posX, opacity, look, color?}`
- `Overlay {id, text, x, y, size, color, bg, font, start, end, subtitle}`
- `Transition {id, track, aId, bId, type, dur}`

### 4.4 P2P mesh (`src/lib/mesh.ts`, `useMesh.ts`)
Singleton `mesh` with `selfId` (random 8 chars) and `name` (Android / iOS / Mac / Windows / Device from the user agent).
- **Messages:** `telemetry {name, battery, storageMB, recording}`, `record {on, at}`, `ping {t}`, `pong {t, to}`, `bye`.
- **Heartbeat:** every 2 s, sends telemetry and ping; drops peers not seen for 12 s. Latency = half round-trip of ping/pong.
- **send()** posts to the BroadcastChannel and every open data channel.
- **Signaling codes:** JSON → deflate-raw (`CompressionStream`, prefix `P1`) or raw (`P0`) → URL-safe base64. Offer `{k:"o", s:session, sdp}`, answer `{k:"a", sdp}`.
- **API:** `joinLocal(id)`, `leave()`, `createOffer(session)`, `acceptAnswer(code)`, `answerOffer(code)`, `sendTelemetry()`, `onMessage(fn)`, `subscribe/getSnapshot`.
- `useMeshPeers()` = `useSyncExternalStore(mesh.subscribe, mesh.getSnapshot, () => [])` (empty list during SSR).
- `mesh.selfRecording` is updated by CameraTab so telemetry reports the recording state.

### 4.5 Capability matrix (`src/lib/capabilities.ts`)
`CapabilityMatrix {probedAt, permissions{camera, microphone, storage}, rear: CameraCaps, front: CameraCaps, codecs[], microphones, native}`; `CameraCaps {available, deviceId, label, maxWidth, maxHeight, maxFps, resolutions[], fps[], highSpeed[], iso, exposure, focus, whiteBalance, colorTemperature, torch, zoom}`. `loadMatrix()` reads the cached copy (exported, not used at startup — the probe runs on every launch).

### 4.6 Native bridge (`src/lib/native.ts`, Android Java)
`registerPlugin("MultiCamNative")`; `isNative()` = native platform **and** plugin available; browser fallbacks are used otherwise.
| Method | Java implementation | Used by |
|---|---|---|
| `getCapabilities()` | Camera2: per camera id facing, MediaRecorder output sizes, fps ranges, constrained high-speed sizes/fps, CamcorderProfiles, ISO range, manual-sensor & tone-curve flags; codecs | `probeDevice`, `CaptureProPanel` |
| `getThermalStatus()` | `PowerManager.getCurrentThermalStatus()` (API 29+), temperature | `CaptureProPanel` (every 2 s) |
| `listAudioInputs()` | `AudioManager.getDevices(INPUTS)` typed usb / bluetooth / wired / builtin | not called by UI |
| `setPreferredAudioInput({id})` | Routes to the chosen input; starts Bluetooth SCO for BT | Mic dropdown |
| `startHighSpeedRecording({cameraId, width, height, fps})` | Constrained high-speed capture session → H.264 MPEG-4 file | not called by UI |
| `stopHighSpeedRecording()` | Stops and returns path and duration | not called by UI |
`MainActivity` registers the plugin before `super.onCreate`. `thermalLabel()` maps status 0–6 to Russian labels.

### 4.7 Storage map
| Store | Key / name | Content |
|---|---|---|
| localStorage | `multicam-pov-state-native` | Persisted store fields (4.2) |
| localStorage | `multicam-capability-matrix` | Last probe result |
| IndexedDB | DB `multicam-pov-media` v1, store `clips` (keyPath `id`) | Recorded clips `clip-<ts>` and imports `import-<ts>`: `{id, createdAt, camera, mode?, profile?, playbackRate?, blob, kind?, name?}` |
| Window event | `multicam-clips-changed` | Fired after every save; Editor reloads media |
| Downloads | `multicam-render-manifest.json`, `multicam.edl`, `multicam.xml`, `multicam-pov-YYYY-MM-DD.zip` | Export outputs |

No server, database, authentication or network API is used; all features work offline.

### 4.8 Internationalisation (`src/lib/i18n.ts`)
`useT()` returns `t(key)` and `tip(key)` based on store `language`. Full dictionaries exist for English and Russian, with fallback to English; Settings and nav labels carry their own 17-language tables. Many camera/editor labels and all `HELP` texts are hard-coded in Russian.

### 4.9 Module interaction diagram
```text
routes/index.tsx ─► MulticamApp ─► MulticamStoreProvider (context)
                       │  useMeshBridge ◄──► mesh (BroadcastChannel / WebRTC)
                       ├─ SplashScreen ─► probeDevice ─► native.getCapabilities
                       ├─ ConnectModal ─► mesh.joinLocal / createOffer / answerOffer / acceptAnswer
                       ├─ CameraTab ─► getUserMedia ─► MediaRecorder ─► IndexedDB clips ─► "multicam-clips-changed"
                       │     └─ CaptureProPanel ─► applyConstraints, AudioContext, native thermal / mic
                       ├─ EditorTab ─► EditorPro ◄─ readClips (IndexedDB)  ; ExportDrawer ─► downloads / JSZip
                       └─ SettingsTab ─► diagnostics, IndexedDB delete, resetProject
```

### 4.10 Error reporting
`src/lib/error-capture.ts`, `error-page.ts` and `lovable-error-reporting.ts` capture runtime errors and render the fallback error page; the root `ErrorComponent` reports with boundary `tanstack_root_error_component`.

---

## 5. Android Packaging
- `capacitor.config.ts`: `appId app.lovable.multicampov`, `appName "MULTI-CAM POV"`, `webDir ".output/public"` (the TanStack Start client build output), `server { androidScheme: "https", cleartext: true }`.
- `AndroidManifest.xml`: permissions INTERNET, CAMERA, RECORD_AUDIO, MODIFY_AUDIO_SETTINGS, BLUETOOTH_CONNECT, READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, READ_MEDIA_AUDIO, READ_EXTERNAL_STORAGE (max SDK 32), WRITE_EXTERNAL_STORAGE (max SDK 29), ACCESS_MEDIA_LOCATION; camera feature optional; `requestLegacyExternalStorage="true"`; `<queries>` for IMAGE_CAPTURE, VIDEO_CAPTURE, VIEW video/*, SEND video/*; MainActivity `configChanges` orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode|navigation|density, `singleTask`; FileProvider `${applicationId}.fileprovider`.
- `variables.gradle`: minSdk 24, compileSdk 36, targetSdk 36. Launcher icons in all `mipmap-*` densities plus adaptive icons; splash images for portrait/landscape densities.
- CI: `.github/workflows/android_build.yml`; Russian build guide in `ANDROID_BUILD_RU.md`.

---

## 6. File Inventory
| File | Responsibility |
|---|---|
| `src/routes/__root.tsx` | HTML shell, head meta, 404 and error pages, QueryClientProvider |
| `src/routes/index.tsx` | `/` route, SEO head, renders MulticamApp |
| `src/router.tsx` | Router + QueryClient |
| `src/components/multicam/MulticamApp.tsx` | Shell, header, nav, mesh bridge, splash gating |
| `src/components/multicam/SplashScreen.tsx` | Startup probe UI |
| `src/components/multicam/ConnectModal.tsx` | ID / QR pairing, scanner |
| `src/components/multicam/CameraTab.tsx` | Viewfinder, HUD, dock, sheet, recorder; exports `TeleprompterControls`, `Accordion` |
| `src/components/multicam/CaptureProPanel.tsx` | Pro capture controls, meters, thermal; exports `codecMime`, `toneFilter` |
| `src/components/multicam/EditorTab.tsx` | Editor wrapper, Chroma/Audio panels, Export drawer |
| `src/components/multicam/EditorPro.tsx` | Preview, transport, timeline, tools, inspector, overlays, transitions, color |
| `src/components/multicam/SettingsTab.tsx` | Settings sections, diagnostics, privacy overlay |
| `src/components/multicam/Help.tsx` | `HELP` dictionary + `HelpDot` |
| `src/components/multicam/ProTip.tsx` | `useLongPress`, `LongPressLabel`, `ProTipPopover` |
| `src/components/multicam/useMesh.ts` | `useMeshPeers` |
| `src/lib/multicam-store.tsx` | Global store |
| `src/lib/mesh.ts` | P2P mesh |
| `src/lib/capabilities.ts` | Device probe |
| `src/lib/native.ts` | Capacitor plugin bridge |
| `src/lib/downloads.ts` | Text and ZIP downloads |
| `src/lib/i18n.ts` | Translations, `useT` |
| `src/styles.css` | Design tokens and custom classes |
| `android/.../MainActivity.java`, `MultiCamNativePlugin.java` | Native host and Camera2/audio/thermal plugin |

---

## 7. Layout & Editor Revision (supersedes conflicting rows above)
- **Bottom nav** is pinned flush to the screen bottom (full width, height `--nav-h` = 4.1rem + safe-area). The Camera screen height is `100% − --nav-h`, so the viewfinder spans from the header to the top of the nav (full height in Clean Frame).
- **Camera dock** sits 1.5rem above the nav; peer cards at 7.75rem. The "Hold any pro control for help" hint was removed.
- **Parameters sheet** fills the camera area (top-2 → bottom-2) and has a sticky header with a **Close (X)** button (`setSheet(false)`).
- **Lane headers** (72 px): video lanes have an **Eye** toggle (`hidden[vN]` — hides the lane from the preview, audio keeps playing) and a **Speaker** toggle (`muted[vN]`); audio lanes have a Speaker toggle (`muted[aN]`). Muted lanes are listed in store `exportMix.excludedAudio`, hidden lanes in `exportMix.hiddenVideo`; both are written into the render manifest (`tracks`).
- **Audio engine:** the preview `<video>` is always muted; sound comes from one hidden `<audio>` per audible item (audio clips on unmuted lanes, video clips with attached audio on unmuted lanes), synced to the playhead (play natively, correct drift > 0.3 s; reverse clips are silent).
- **Video sync:** while playing forward the preview video plays natively at the clip speed and is only re-seeked on drift > 0.3 s; paused/scrub/reverse use seeking. Timeline lanes are memoised so 60 fps playhead updates don't re-render them. Clip analysis (duration, peaks) and thumbnails are cached per clip id.
- **Filmstrip:** video clips show 10 cached JPEG frames tiled every 64 px along the clip (reverse-aware), with the waveform in the bottom third.
- **Playhead:** red triangle handle at the top of the playhead line; press and drag (or press the ruler) to scrub; pauses playback.
- The "Таймлайн · N видео · M аудио" caption was removed.
- **Toolbar:** one row of icon-only buttons with tooltips, in order: Добавить (opens Add menu), Разрезать, Удалить, Текст, Отделить звук, Офлайн‑субтитры, Телесуфлёр.
- **Editor panels:** Переходы / Цвет / Звук are a single tab bar (`panel` state). Tapping a tab opens its panel below and closes the others; tapping the active tab collapses it. The active tab has a primary border, tint and glow.

## 8. Crop, Zoom Bar, Transitions & Release Build (supersedes conflicting rows above)
- **Transport:** Loop removed. Slot 1 = **Crop** (enabled only when a video clip is selected); slot 2 = **Rewind**. In crop mode slot 1 becomes **Apply (✓)** and slot 2 **Cancel (✕)**; either closes crop mode and restores both icons. Apply stores `item.crop {x,y,w,h}` (% of frame; full frame clears it) rendered as `clip-path: inset(...)`; Cancel discards the edit.
- **Crop overlay:** draggable box (move by dragging inside, 8 edge/corner handles, min 10 %), rule-of-thirds guides, dimmed outside, buttons По вертикали / По горизонтали / По центру.
- **Zoom bar:** its own non-scrolling row under the transport: − button, logarithmic slider (8–600 px/s, thumb fixed 1.25rem), + button. Only the timeline scrolls horizontally.
- **Lane labels** are always "Video" / "Audio" (no numbers); the Inspector title uses the same labels.
- **Transitions:** 5 categories × 6 items — Базовые (dissolve, fade, flash, white, desat, dim), Движение (slide, wipe, zoom, slideV, wipeV, zoomOut), Эффекты (blur, glitch, spin, shake, invert, rainbow), Фигуры (iris, diamond, doors, doorsV, corner, diagonal), Объём (flip, flipV, cube, tilt, swing, fold).
- **Color / Sound tabs:** compact rows; the color hint sits on one line with its help icon.
- **Release build:** CI uses JDK 21 (Capacitor 8), passes `versionCode = run number`, signs via Gradle `signingConfigs.release` from `ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` secrets (temporary key fallback with a warning), and outputs both a signed APK and a Play-ready AAB.

---

## Layout & audio update (camera, settings)
- **Camera top-right cluster:** Clean-frame toggle and AI toggle in the HUD row; directly under AI, a round front/rear camera switch (same right edge). The switch was removed from the bottom dock, which now holds Parameters · Shutter · Pause/Photo · Marker.
- **Camera top-left stack (top→bottom):** HUD chips row → PHOTO/VIDEO switcher → recording timer (`00:00.0`) → role/session label (`СОЛО · POV-842`, or recording/paused/controlled-by-host text).
- **Parameters sheet:** the standalone help dot that sat under "Hold to lock" (above "Объективы и зум") was removed. In "Объектив", the Anamorph help dot sits right after the "Анаморф" label.
- **Sound meter rail (`AudioRail`):** VU bar (−60…0 dB scale) + vertical **peak-ceiling** slider on the same scale (red line on the VU bar marks it) + gain −/reset/+ buttons (−24…+12 dB). State: `audioCeiling` (dB, default 0, not persisted), `audioGain` (linear).
- **Limiter (`src/lib/audio-limiter.ts`):** gain → DynamicsCompressor (threshold = ceiling, 20:1, knee 0, 1 ms attack, 50 ms release) → WaveShaper hard clip at the ceiling. Used by the meter and by the recorder (applied whenever gain ≠ 1 or ceiling < 0), so neither the meter nor the recorded audio exceeds the ceiling.
- **Vertical sliders (`ui/slider.tsx`):** track/range use orientation-aware sizes so the thumb stays inside the track.
- **Settings header:** the "MULTI-CAM POV" brand text is hidden on the Settings tab.
- **Privacy modal:** fixed between the app header and the bottom nav, with its own scroll area and an X close button.
- **Media library:** exists only inside the Editor (`EditorPro`), height-capped with internal scrolling.

## UI refinement (Oct 2026)
- Camera: front/rear switch sits in the bottom-left dock, immediately left of **Параметры**. Battery chip removed from the top chips row. Top-right cluster order: **AI**, then clean-frame eye.
- Параметры sheet: section headers have no "?" icons; **Ложные цвета** (`falseColor`) and **Звук‑метр** (`audioMeter`) items now carry HelpDots.
- Editor header: **Медиатека** button (folder icon) left of **Экспорт**, shown only on the Editor tab; toggles store `mediaOpen` (not persisted). Dropdown lists all stored clips; tapping one adds it to the timeline and closes the menu. The old inline media grid was replaced by this dropdown.
- Timeline ruler labels/ticks use full foreground colour for legibility. Glass panels use stronger blur plus inset highlight and drop shadow.

## UI refinement (solid surfaces, slim scrollbars, camera stack, sound meter)
- All surfaces are opaque: `--glass`/`--overlay` are solid, `backdrop-filter` is globally disabled, modal backdrops use `bg-background`.
- Scrollbars: global thin (5px) rounded thumb, transparent track; `.scrollbar-none` still hides them.
- Camera bottom dock center column, bottom→top: shutter, ФОТО/ВИДЕО selector, timer + role·session label.
- Звук‑метр (`AudioRail`): left = live level bar, right = black-knob slider. The knob sets `audioCeiling` (-60..0 dB) and maps linearly to `audioGain` (-24..+12 dB); the bar is clamped to the knob height. No text or +/- buttons.

## 2026-10-16 — Звук-метр (gain knob + VU + scale)
- AudioRail: VU bar and gain slider share identical height/width (both inside py-2 tracks, h-40).
- Right scale column (bottom→top): 0 дБ (mic muted), +6, +12, +18, +24, MAX.
- Knob 0…30 → live GainNode (0 = silence, 18 = unity, 30 = +12 dB) and limiter ceiling (−60…0 dB); recorder uses the same audioGain/audioCeiling.
- VU fill: multi-color gradient green→cyan→blue→purple→orange→red; never rises above the knob.

## Звук-метр: финализация ручки усиления (2026-10-17)
- Дефолт ручки — отметка +18 дБ (knob 18 из 30): store defaults `audioCeiling: -24`, `audioGain: 1` (вход 1:1 без буста). Раньше дефолт был MAX (ceiling 0 дБ → knob 30).
- `ui/slider.tsx`: `aria-label` теперь пробрасывается на Thumb (элемент `[role=slider]`), а не на Root — раньше accessible name терялся.
- `.gain-knob [role=slider]`: невидимая touch-зона 48px (`::before` inset −16px), `cursor: grab/grabbing`, `touch-action: none`. Драг — штатный Radix pointer-механизм (мышь+тач), обновляет GainNode/лимитер в реальном времени через `onValueChange`.
- Проверено Playwright (390×844, fake media): стартовое значение 18, драг вверх → 27, вниз → 3; VU-бар и трек одинаковой геометрии, шкала 0 дБ…MAX справа.

## 2026-10-17 — Звук-метр: native range slider
- Gain control is now a native `<input type="range" min=0 max=24 step=0.1>` (`.gain-range`), vertical via `writing-mode: vertical-lr; direction: rtl`. 48×48px thumb: white ring, black core. Browser handles all mouse/touch drag.
- Always starts at +18 dB on mount. 0 = mute, 18 = unity gain (1×), 24 = +6 dB. Limiter ceiling = −60 + v/24·60 dB (default −15 dB).
- `input`/`change` update the live GainNode, compressor threshold and clipper curve right away (the audio chain isn't rebuilt), then save `audioGain`/`audioCeiling` to the store so recording uses them too.
- The slider works even when no mic is available. Scale labels: 0 / +6 / +12 / +18 (bold) / +24 dB. The older Radix `.gain-knob` notes above no longer apply.

## Visual Skin (Screenshot 43, light premium)
- Tokens in `src/styles.css` `:root`: light lavender background, white cards, indigo→violet `--gradient-primary`, `--shadow-soft`, `--shadow-glow`, `--gradient-stage` (radial shell backdrop), radius 1rem.
- Skin overrides live in the "Light premium skin" block at the end of `styles.css`; they change colors/shadows only — no control moved, resized or reordered.
- Active states (nav tab, editor tab, connect pill, segmented, HUD chips) use the gradient + glow.

## Audio Meter ("Звук‑метр") geometry
- Column height `h-48`. VU bar `w-2.5` (widened), no gap to the native gain range; scale column `w-8`.
- VU bar and scale use `py-[24px]` = half the 48px thumb hitbox, so the bar's 0–100 % maps exactly to the thumb's travel; the level is clamped to the knob's ceiling, so the bar never passes the thumb.
- Range 0…+24, default +18 (unity). Thumb = 48px invisible hitbox around a white ring with primary core.

## Theme engine & contrast hardening (2026-10-18)
- `theme: "light" | "dark"` lives in the global store (`multicam-store.tsx`), persisted to localStorage with the other settings. `MulticamApp` toggles the `dark` class on `<html>`; all colors resolve through the semantic tokens in `src/styles.css` (`:root` = light, `.dark` = dark).
- Light palette: bg #F8FAFC with ambient gradient glow, cards #FFFFFF, borders slate-200, text #0F172A/#334155. Dark palette: bg #0B0F17, cards #1E293B, borders slate-700 with a 30% purple tint, text #F8FAFC/#CBD5E1.
- Primary accent gradient: `linear-gradient(135deg, #6366F1, #A855F7, #EC4899)` (`--gradient-primary`) used for the play button, active tabs/pills and the theme segment control.
- Zero-blending rule: every card, button, chip, timeline container and settings row carries a 1px `var(--border)` ring plus `--shadow-soft`; buttons get an active scale press and a hover lift. Card radius 20px, pill/button radius 12–16px.
- Settings opens with a "Theme" section: a 48px-high segmented Light/Dark control (Sun/Moon icons) localized for all 17 languages.

## Первоначальная диагностика камер: независимый процесс и возобновление (2026-11-19)

- `CameraAuditService` работает в Android-процессе `:camera_audit`, читает только характеристики камер и объявления MediaCodec. Не открывает реальные камеры, микрофон или MediaRecorder. Это **не** полноценная проверка качества и работы записи.
- Этап 1: `CameraManager` → отдельные Camera2 metadata entries; `AtomicFile` сохраняет результат после камеры. Повторный запуск пропускает успешные entries.
- Этап 2: `CameraAuditCodecStage` → до 6 объявленных размеров × 4 частоты кадров на камеру, только декларации энкодеров, результаты покамерно сохраняются; не создаются видеоклипы. После закрытия приложение возобновляет оба этапа с последнего сохранённого шага. Заявленная совместимость кодека **не** гарантирует успешный файл.
- `CameraAuditPlugin.getStatus()` отдаёт только компактную сводку на полоску камеры. Полный `getPassport()` доступен по запросу и не передаётся в WebView при регулярном обновлении; `CameraAuditBanner` существует только в `CameraWorkspace`.
- Разрешение на камеру запрашивается отдельно. Android может прервать отдельную службу при сворачивании, выгрузке или ограничении батареи; продолжение при следующем открытии не должно выдавать пропущенные тесты за успех.
- `cameraAuditProgress()` считает **только два базовых этапа**, а не 37 разделов новой полной диагностики. Глубокие функциональные и практические тесты остаются отдельной незавершённой частью пятого направления.
- `CameraAuditResourceGuard` считывает Android lowMemory/thermal status перед следующим объективом и очередным набором объявлений кодеков. При опасности сохраняется пауза `retry` с прежними контрольными точками; у пользователя остаётся право на запись, пробного захвата здесь нет.
- `camera2EnumeratedIdCount` и `physicalIdsDisclosed` — разные счётчики, физические ID могут быть частью логической камеры, складывать их нельзя. Полоска прекращает частый опрос WebView после 30 с неизменного состояния; повторное открытие возобновляет сохранённую проверку.




### 2026-11-25: saved diagnostic trials and anonymous passport
The existing CameraDiagnostics screen offers continuation of durable WebView trial tasks using the same exclusive diagnostic lease, resource guard and real verifyMode path. Resume never repeats the full capability-discovery scan and never equates Camera2 IDs with WebView IDs. Explicit download reads the initial Camera2 passport once, exports allowlisted numerical declarations and not-run candidates with anonymous aliases; it does not trigger a capture. Diagnostic controls wrap inside narrow panes and the landscape tablet dock reserves bottom inset space.


### 2026-11-25: practical stabilization evidence and explicit audit resume
Validated real Camera2 CaptureResult probes survive screen/app recreation in a bounded local journal keyed by camera and exact mode, with context invalidation and no recorded-file claim. The anonymous export shares the Camera2 alias space and includes measured-frame counts; unknown probes do not replace previous valid results. The camera-only progress banner permits explicit resume after a pause or stalled status, using the original service checkpoints. No automatic capture is introduced. Diagnostics stop on inability to persist the queue. The banner scrolls internally on small fold/tablet windows.


### 2026-11-25: use real finalized native recordings in initial diagnostic evidence
The native capture history persists versioned MP4 timestamp/tail fields. On explicit passport export, the first-run candidate list is matched against actual finalized native recordings by Camera2 ID and exact dimensions/FPS request, without starting a camera. Historical or interrupted evidence remains unknown, and ordinary recordings do not certify the candidate encoder or full Sensor→Preview→Encoder→File→Editor→Export chain. The separate anonymous native/fold report retains tail and PTS fields. The native panel stops hidden status requests and refreshes on visibility restoration; service recording is untouched.


### 2026-11-25: prepare a saved native trial and reachable recording controls
The native panel can prepare the next exact AVC recording candidate from the durable first-run plan and skip modes with prior recorded evidence. It rechecks native ownership and current selection before applying settings, does not start capture, and never substitutes a high-speed/HEVC-only mode. Existing recording controls are adjacent to the preview and become a side rail on landscape tablet windows. Direct native surfaces are hidden when outside the current VisualViewport or pinch-zoomed; recording is not interrupted. The audit bridge coalesces actual unsettled native calls across remounts.


### 2026-11-25: durable per-mode evidence and native fold workspace
Keep a separate bounded archive of up to 128 native finalized recording observations, without file paths or error messages, in the same atomic SharedPreferences commit as the existing recent history. The WebView still validates all evidence before classifying a mode as recorded. The next-mode action displays the last reconciled list and counts, not full-pipeline certification. Saved terminal native states allow the next diagnostic operation. Unsettled frame/history queries share the native promise. The native Camera2 workspace uses the observed safe fold region and retains internal scrolling, without changing the WebView camera layout.


### 2026-11-25: stabilization trials by actual camera/FPS target
The Camera2 preview probe now sets an advertised AE target range and requires matching CaptureResult range along with the stabilization observations. The range is not measured frame rate. Old confirmations without this field are not valid exact-mode evidence. The existing diagnostic panel supports a user-authorized sequence of up to four short YUV trials, one when resource telemetry is unknown, skipping saved exact-mode results. Stops on unknown native response, recording, hidden state or user cancellation between trials. No media is recorded. The native workspace emits its existing layout event when switching camera mode and keeps controls inside a single measured fold pane.


### 2026-11-25: actual preview sensor observations and release test repair
The matching Camera2 stabilization CaptureResult also contributes available ISO, exposure time, focus distance and AF/AE/AWB states. These are one frame's measured metadata, not a manual-control capability test. The allowlisted snapshot is saved with the exact-mode evidence, shown in CameraDiagnostics and exported anonymously. Four obsolete static regression assertions from CI run 45665643267 were updated to verify the stricter replacement behavior rather than the old source spelling. No existing test removed. Native scrolling reserves the bottom navigation inset.


### 2026-11-25: repair strict typing and measure preview cadence
CI run 45671153907 passed all 1149 tests, then rejected index-signature dot access and explicitly undefined optional evidence fields. Use bracket access and omit absent optional properties; do not relax TypeScript flags. Matching consecutive sensor frame timestamps now contribute a bounded sensor cadence observation plus reported frame duration to the existing Camera2 snapshot. Invalid, missing or discontinuous timestamps are not turned into FPS evidence. No new capture session, no encoded-file FPS claim. Mode switch and status text wrap inside the native fold/tablet workspace.


### 2026-11-25: complete preview observation on non-stabilized lenses
Camera2 exposes actual bounded YUV sizes independently of MediaRecorder. Preview trials can select a real small stream and advertised FPS range if HD is unavailable. When stabilization is not declared, the same bounded session observes actual matching frames without claiming system stabilization. Old declaration-only rows do not count as preview evidence. The diagnostic screen reports exact-mode preview coverage; explicit preflight rejection does not block the next camera, unknown runtime response still stops the sweep. Native preview snapshots support atomic visible-viewport validation. Prior release v1.0.1872 passed all 1150 tests and APK/AAB build.


### 2026-11-26: real short native diagnostic video
The existing next-mode action now has an explicit companion action to capture one four-second silent MP4, with confirmation, camera permission, shared diagnostic lease, resource guard and current native ownership check. It uses the existing NativeCaptureService and regular file finalization/inspection/archive, not simulated video evidence. Android arms a generation/capture-ID-guarded worker timer only after MediaRecorder starts in either recording path. Ordinary recording is unlimited by this timer, diagnostic pause is disabled, user stop still works. The status and anonymous journal identify diagnostic clips. No automatic capture on UI mount or hidden background sweep; one action authorizes one clip. Last CI #45682108958 passed 1154 tests and published v1.0.1873.


### 2026-11-26: bounded foreground diagnostic clip sequence
The native panel optionally runs up to three explicit, sequential four-second diagnostic clips. A pure disposition helper rejects stale/foreign acknowledgements and waits for the exact capture ID, matching mode, service destruction and durable finalized journal evidence. The next action rechecks resource/ownership and current lens availability; a failed result, timeout, stop, hidden tab or unmount prevents another clip. Ordinary recording remains independent. Native start rejects diagnostic clips while any previous service instance is still alive. Previous CI #45687861355 passed 1156 tests and published v1.0.1874.


### 2026-11-26: restore practical camera coverage in the Camera-only banner
After declaration stages finish, the top Camera banner reads bounded saved candidate and finalized recording evidence and shows ordinary AVC-mode coverage. It updates on visible entry and durable recording completion events, not a new polling loop. The action opens the existing Camera2 interface, never records without consent. Untried modes precede unsuccessful observations on the next invocation. All diagnostic ownership checks and explicit return to WebView reject a still-active native service, even with a terminal-looking state. Previous CI #45690605086 passed 1159 tests and published v1.0.1875.


### 2026-11-26: Android resource-backed practical sweep
The diagnostic resource snapshot reads sticky battery level/power and StatFs for the actual app files volume on the existing camera query worker, with one in-flight request and bounded WebView wait. Native diagnostics never substitute the browser storage quota. The approved short-video sequence permits up to eight clips with extended storage threshold, and stops after one when resource data is unknown. Production preview uses the same atomic visible-viewport snapshot tested for folds and tablets. Corrected four outdated ownership test fixtures from CI #45692535178 and added explicit terminal-but-active handoff coverage; no safety checks weakened.


### 2026-11-26: native diagnostic clip to real editor media
An explicit action imports the latest completed diagnostic MP4 (up to 32 MiB) from the service's own canonical private video directory through the local Capacitor file URL, never an arbitrary caller path or base64. The clip uses the existing IndexedDB add/read-back workflow and the actual stored blob's decoded first frame. No original replacement or automatic timeline insertion. A bounded local observation is exported without paths or identifiers; editor decode is not full export proof. Hidden/unmounted UI aborts further work. Previous CI #45699740826 passed 1167 tests and published v1.0.1877; tablet T-15 confirmed.


### 2026-11-26: actual diagnostic export through the existing editor renderer
An explicit second diagnostic action uses the already verified persisted MP4 and the production one-clip VP8/Opus WebM renderer with a bounded two-second trim, 720p/30 and separate output record. It reopens and compares sampled bytes, verifies the decoded output dimensions/first frame and saves anonymous evidence. No Downloads publication or complete NLE certification is inferred. Cancellation and robust renderer cleanup protect device resources. Timeline restoration waits for media loading and retains the original zoom/scroll pairing. Fixed missing JSObject import from prior CI #45702634397 (1170 tests passed, Javac failed).


### 2026-11-26: linked diagnostic media chain
One explicit action records a single bounded diagnostic MP4, waits for durable completion and service destruction, then imports and decodes the exact capture and invokes the production short WebM render. A separate continuation action works on the latest saved clip without recording again. Each stage is cancellable and rechecks native ownership/resources. The existing individual stages and eight-clip recording-only sweep remain available. Editor timeline geometry changes retain a content-time anchor, including temporary clamping by wider windows. CI #45704529488 passed 1172 tests and published v1.0.1879.


### 2026-11-26: bounded complete media-chain batch and linked progress
An explicit action can run up to three sequential diagnostic media chains, with existing safety/ownership checks and stop on the first unconfirmed stage. The Camera-only banner shows editor/export counts matched to retained diagnostic capture IDs, mode and bytes; it no longer disappears on recording-only completion. Lightweight observation readers avoid importing render code for progress display. Previous CI #45714732378 passed 1176 tests, published v1.0.1880 and confirmed T-10.


### 2026-11-26: Camera2 high-speed evidence and viewport anchor persistence
High-speed capture freezes the actual selected camera/mode at start and only marks the requested mode recorded if encoded dimensions, head/tail sampled FPS and late samples match; otherwise the evidence remains unknown. Pending timeline anchor writes are cancelled on reflow. CI #45714732378 had passed 1176 tests and published v1.0.1880 before this package.

### 2026-11-26: release-signing gate and stronger media evidence

Android CI no longer creates an ephemeral signing key. A GitHub Release is published only when all four persistent signing secrets are configured and both APK/AAB signatures verify; otherwise artifacts remain unsigned CI-only outputs. High-speed recording evidence requires clean bounded head and tail MP4 sample windows, monotonic/non-duplicate presentation timestamps, a matching video track, exact dimensions and matching sample FPS. Diagnostic editor/export history is deduplicated by capture ID; conflicting camera/mode identities are discarded. Tablet and measured fold Settings controls plus Editor tabs receive 44px minimum touch height; phone CSS is unchanged.

### 2026-11-30: package 24 — diagnostic identity and display lifecycle
A retained native recording counts toward first-run practical coverage only with finite positive measured head/tail FPS and confirmed near-end samples. Editor and export evidence must be valid and chronologically follow the exact saved capture. Standalone diagnostic export checks current resource safety, visible UI, current lease, terminal service state, exact mode and original bytes before invoking the existing renderer. Native TextureView placement clips subpixel rounding tolerance to the actual measured safe pane (including hinge and cover boundaries), rejects undersized results, and retains the existing viewport checks. Responsive paint scheduling ignores callbacks from cancelled visibility generations; heavy screens still require fresh frame cadence. No schema migration, new capture provider, new renderer or phone layout redesign. Package 23's strict TypeScript test callback uses the actual nullable-duration contract rather than a narrowed fixture type. Pending CI, no physical device acceptance claimed.

### 2026-11-30: package 25 — finish outstanding media chains
The practical diagnostic mode list now exposes distinct recorded, editorVerified and exportVerified states from the existing retained-capture evidence. Recording-only selection still skips recorded modes; full-chain selection instead skips only modes with linked export evidence. The latest eligible retained clip is resumed first; otherwise a new short diagnostic clip for a previously recorded mode requires explicit informed consent. Stage counts and mode rows refresh after successful capture/import/export; selection is revalidated before each trial. Original clips are preserved, existing resource/ownership guards and three-chain/eight-recording limits remain. The Settings lifecycle regression test models late cancelled RAF callbacks and requires three fresh frames. No new renderer or storage schema. CI pending.

### 2026-11-30: package 26 — bounded multi-position decoder evidence
Explicit diagnostic MP4 import and short WebM export now attempt decoded seek positions at the middle and near the end using the same offscreen video and one existing bounded timeout. Ordinary playback verification retains its first-frame-only behavior. Optional verifiedSeekFrames (0–2) is persisted in existing observation records without a migration; old records remain valid. Only matching seek position, readyState, and dimensions count. Unknown duration, unsupported seeking and timeout do not invent extra evidence; abort/error still fail and clean up decoder resources. This is sampled playback evidence, not all-frame, encoded FPS or OEM certification. CI #1903 confirmed package 25 and earlier package 23/24 changes: 1206 tests, TypeScript, SPA, WebView69, sync, APK/AAB passed; unsigned CI artifacts, public release skipped.

### 2026-11-30: package 27 — explicit sampled coverage and adaptive pairing
Package 26 was confirmed by CI #1904: 1207 tests, TypeScript, SPA, Android9 WebView69, Capacitor and APK/AAB passed; unsigned CI artifacts only. The per-mode practical diagnostic summary now distinguishes first-frame import/export success from three-position decode evidence. Three-position chain coverage requires both retained observations to have verifiedSeekFrames=2, with identical capture ID and mode and correct temporal order. No new capture, render, or repeated attempt is triggered by displaying these counts. Fold/tablet pairing dialog content is constrained to its measured pane/viewport minus padding, host/camera controls wrap and retain minimum touch height, and session ID labels wrap. Role selection has aria-pressed; session-code input has an accessible name and canonical twelve-digit bound. Phone geometry is unchanged. Two targeted tests cover linked evidence and adaptive dialog contract. New CI pending; TalkBack and OEM visual acceptance not claimed.

### 2026-11-30: package 28 — explicit completion of sampled diagnostic chains and accessible focus recovery
The existing basic recording and full-chain actions retain their previous scope. A separate explicit three-position completion action selects modes lacking linked middle/end evidence for both MP4 and WebM, even when basic import/export succeeded. It resumes the latest eligible diagnostic clip when available, requests explicit consent for any new short recording, preserves originals and resource/ownership checks, and stops if required evidence is incomplete; no automatic retry or false all-frame claim. Shared dialog focus containment now excludes hidden/inert ancestors and disabled fieldsets, and recovers Tab/Shift+Tab when the active element is no longer an eligible focus stop. This applies to connection, export and privacy dialogs on fold/tablet and other layouts without geometry changes. CI #1905 confirmed package 27; package 28 pending.

### 2026-11-30: package 29 — resume archived diagnostic exports
An unfinished diagnostic export can now use a previously imported MP4 from the editor library even when the latest native capture has changed. Candidate selection requires matching retained finalized diagnostic evidence, capture ID, camera/mode/bytes/time, and applicable editor observation. Three-position continuation requires existing three-position editor evidence. The persisted source is reopened and checked for diagnostic identity, profile, camera, MIME and bytes before explicit consent and rendering. Missing sources are not credited. Existing native ownership and resource guards remain; failed export does not trigger a new capture. No original is replaced. CI #1906 confirmed package 28 with 1211 tests and APK/AAB; package 29 pending.

### 2026-11-30: package 30 — timeline selection recovery
Editor project metadata now retains the selected timeline item through Activity recreation and rapid editor remounts. Only a unique surviving item ID is accepted; deleted, duplicate, malformed or explicitly deselected IDs are not restored. Existing pending snapshot, deferred disk writes, pagehide flush and single parse per mount are reused, without copying media or restoring playback/recording. This addresses the selected-clip recovery portion of fold/tablet editor requirements, not all visual fold or tablet scenarios. Two executable persistence tests added. CI #1907 confirmed package 29; new CI pending.

### 2026-11-30: package 31 — explicit lens availability and stable fold workspace
The native camera panel retains a selected Camera2 ID when enumeration temporarily loses it. An absent selected ID is shown explicitly and blocks ordinary preview/start; the user can choose a different public ID or wait for the previous one to return. Active recording status remains authoritative. Physical members of a logical camera are displayed separately from independently enumerated public IDs, without claiming independent openability. The shared fold adapter retains the previous measured pane during small size changes if it still meets size and overlap limits (60% overlap, at least 85% of the largest usable area); unavailable or materially smaller panes are replaced, using only current measured intersections. The preference clears on untrusted/single-region geometry. No new observers or phone/tablet breakpoint changes. Four targeted tests added. CI #1908 confirmed package 30 with 1215 tests, TypeScript/SPA/WebView69/sync/APK/AAB; unsigned artifacts. New CI pending.

### 2026-11-30: package 32 — capture selection freshness
Ordinary native preview and recording revalidate the requested camera ID, resolution and FPS against the live selection and current enumerated profiles after Android permission/confirmation and before dispatch; recording additionally requires the exact declared FPS candidate. Hidden/unmounted panels, active diagnostic ownership and ambiguous/disappeared IDs reject the request. No automatic replacement. Package 31 CI #1909 passed 1217 of 1219 tests; two source contract assertions expected the old fold workspace call signature. Updated those assertions to require the new previousWorkspace argument while preserving the same safety checks. New executable selection test added. New CI pending.

### 2026-11-30: package 33 — archived editor continuation and snapshot ordering
Previously imported diagnostic MP4s with first-frame-only evidence can now resume explicit three-position verification from the existing library without new capture. Candidate selection still requires matching retained native journal identity; archived editor re-decode validates clip identity, MIME, bytes, dimensions, duration and all three positions before updating evidence. The existing resource and ownership guards are repeated before export. Failed or cancelled sampling does not certify results or initiate new recording. New successful direct editor project saves supersede older deferred snapshots, preventing stale montage/selection restoration during rapid fold/tablet remounts. Three executable regression tests and extended candidate assertions. CI #1910 confirmed packages 31–32: 1220 tests, APK/AAB and required web checks passed; unsigned artifacts. Package 33 CI pending.

### 2026-11-30: package 34 — editor zoom and tool panel recovery
Editor metadata now stores optional bounded manual timeline zoom (8–600 CSS pixels per second) and selected transitions/color/audio panel. Automatic fit is kept when no manual preference exists. A temporary larger viewport can increase the effective minimum zoom without overwriting the saved user preference; returning to the smaller viewport restores the preferred scale. The existing project snapshot queue and time-based scroll anchor are reused. No media copy, playback restoration or new observer. Two executable tests added. CI #1911 confirmed package 33 with 1223 tests and APK/AAB, unsigned artifacts; package 34 CI pending.

### 2026-11-30: package 35 — practical diagnostic completion visibility
The camera banner uses linked three-position MP4/WebM coverage rather than hiding after first-frame export alone. Counts distinguish basic recording/import/export from sampled editor and linked sampled chain; zero candidates or unavailable evidence do not imply completion. Conflicting native capture identities cannot credit the media stages. Anonymous offline reports include aggregate practical coverage and measured seek counts, without raw capture IDs or paths and without claiming all-frame or Downloads verification. Two executable tests added. CI #1912 confirmed package 34 with 1225 tests and APK/AAB; unsigned artifacts. New CI pending.

### 2026-11-30: package 36 — diagnostic WebM Downloads publication
Explicit user consent permits a linked diagnostic WebM to be copied from IndexedDB to Android 10+ MediaStore Downloads. Bounded 128 KiB blocks, one native worker/session, temporary cache staging, expiry and readback SHA-256 comparison; failed publication removes only the newly inserted row. Old WebViews use FileReader fallback. Historical verification is persisted only against the exact export identity and exposed anonymously; it is not proof of current public file existence or all-frame decoding. Android below 10 remains unsupported for this publication path. CI pending.

### 2026-11-30: package 37 — selectable diagnostic Downloads continuation
All retained linked WebM export observations can be selected explicitly, with unconfirmed publications first and historical readback status visible. The selected ID is revalidated against the current observation before transfer; no automatic replacement by another recording. Responsive full-width controls and labels, no new background observers. CI #1914 passed all 1230 unit tests but failed TS2375 in a legacy test fixture assigning undefined to an exact optional property; the fixture now omits the field. Added selection and anonymous publication-evidence tests. Package 37 CI pending.

### 2026-11-30: package 38 — legacy Android diagnostic Downloads
On Android 7–9 the explicit Downloads action requests the existing legacy storage permission, checks mounted storage, creates a unique new file and verifies the entire copied content with SHA-256 readback. Android 10+ retains MediaStore. Existing files and private originals are not overwritten. Failed new copies are removed. The begin deadline accommodates Android permission UI. Prior CI #1915: completed/success. New CI pending.

### 2026-11-30: package 39 — camera preferences and Settings recovery
Explicit lens mode choices are stored separately per public Camera2 ID (bounded to 64 entries) and revalidated against current declarations when that lens is selected again. No saved mode claims recording proof or opens a camera. Explicit microphone preference survives remounts; a one-time consent to silent capture after denial no longer changes the persistent preference. Mode/audio controls are disabled during pending operations. Settings remembers the last explicitly opened advanced tool and offers an explicit resume shortcut on remount, keeping the initial Settings render lightweight and never auto-mounting heavy diagnostics or starting capture. Two executable tests. CI #1916 confirmed package 38, 1232 tests, required web checks and APK/AAB passed, unsigned artifacts; new CI pending.

### 2026-11-30: package 40 — linked Downloads coverage
Practical diagnosis counts historical Downloads publication per exact planned camera/mode and linked capture/editor/export timestamps; repeated publications do not inflate mode counts. The banner and per-mode last reconciliation distinguish published modes from sampled playback, and keep the explicit diagnostic entry available when publication remains unconfirmed. No automatic publication. Historical evidence does not imply current public file existence. CI #1917 failed one obsolete source assertion requiring a permanent audio toggle on microphone denial (1233/1234 tests); the updated contract requires explicit silent-capture consent and preservation of the audio preference. One new executable coverage test. New CI pending.

### 2026-11-30: package 41 — serialized camera discovery
Native recording panel uses one shared discovery queue for initial enumeration, explicit refresh and availability/visibility events. In-flight results invalidated by newer requests cannot replace the current profile list; bursts coalesce into one trailing read. Capture status remains authoritative and new preview/record dispatch is guarded while discovery is pending. Explicit refresh is available even with an existing list. No extra availability observer. One executable queue test. CI #1918 confirmed packages 39–40, 1235 tests, required web checks and APK/AAB passed; unsigned artifacts. New CI pending.

### 2026-11-30: package 42 — large landscape editor workspace
For single-pane landscape tablet windows at least 1100 CSS px wide, the existing editor uses a two-column workspace: monitor, transport and zoom on the left, transition/color/audio tools on the right, full-width timeline and toolbar below. CSS only, same mounted controls and refs; compact windows and separating folds retain the previous arrangement. Side tools have bounded vertical scrolling. Added source contract test; pixel layout and sticky behavior not verified on a real browser/device. CI #1919 completed/success; package 42 pending.


### 2026-11-30: package 43 — accessible montage and consistent capture identity
Transition palette retains pointer dragging and offers explicit application after the selected video clip only when a unique adjacent video on the same track exists. Both paths use the existing transition state and duration. Timeline clips can be selected with Enter/Space, existing transition markers support click/keyboard activation, and the playhead handles bounded arrow, Home/End and PageUp/PageDown seeking. Delete shortcuts ignore editable controls and modal dialogs. Diagnostic recording, linked media coverage and archived continuation share one bounded capture-ID conflict check across retained journal rows: different mode or conflicting finalized timestamp/bytes/diagnostic identity cannot count as proof or resume an archived clip; exact duplicates are safe. No new observers, dependencies, recording provider, export renderer or automatic capture. CI #1920 confirmed package 42, required web and Android APK/AAB passed, release skipped. Package 43 CI pending; no OEM claim or formal index increase yet.


### 2026-11-30: package 44 — explicit diagnostic plan review and exact mode selection
The native recording panel exposes a read-only reconciliation of the persisted plan and recording/editor/export/Downloads evidence, without changing capture settings or starting capture. A specific planned mode can be selected by explicit action, with exact fresh plan and Camera2 profile validation, no fallback to another lens/FPS, and no recording. Diagnostic batches also revalidate the current profile after asynchronous native status and reject pending discovery before each new start. Durable diagnostic completion checks conflicts across recent and archived journal rows, and can reuse exact archived evidence. The old package 43 test fixture now uses distinct IDs for distinct recordings, with a separate conflict rejection test. CI #1921: 1239/1240 tests, TS/SPA/APK/AAB not run. New CI pending; no new observer, storage schema or renderer.


### 2026-11-30: package 45 — exact practical chain and existing WebM sampling
A saved plan row can explicitly start or resume its own unfinished three-position practical chain, without silently choosing another mode. Latest-source and archived continuation are scoped to that requested mode; a completed, missing or ambiguous mode does not start another recording. The existing bounded three-chain path is also available with three-position completion required. An explicit existing-WebM action reopens the exact persisted output, checks identity/type/size, decodes three positions, and upgrades only the matching observation while preserving the original export timestamp and historical Downloads receipt. No new file, encoder, camera, renderer, background observer or publication is created by this recheck. Rechecking the WebM alone does not establish linked MP4 evidence. CI #1922 confirmed packages 43–44, web/Android APK/AAB passed, release skipped; package 45 pending.


### 2026-11-30: package 46 — resume both saved diagnostic files and wide Settings workspace
Before a new diagnostic recording or render, the sampled-chain action selects a linked retained MP4/WebM pair for the exact unfinished mode. It verifies durable capture evidence, matching mode, chronology and output identity, asks explicit consent, then reopens both actual library files with resource and ownership checks between stages. MP4 re-sampling preserves original import timestamp, so existing export and Downloads evidence remain linked. A failed recheck stops without silently recording or rendering; existing manual import/export actions remain. Tablet Settings advanced tools span the full grid width with two action columns only from 760 CSS px, and tablet/measured-fold settings rows wrap. Existing mounts, one scroll and hinge precedence remain. CI #1923: 1245/1245, TypeScript/SPA/WebView69/sync/APK/AAB PASS; unsigned artifacts. Package 46 CI pending, visual layout not claimed.


### 2026-11-30: package 47 — explicit full native MP4 decoder pass
The last finalized short diagnostic MP4 can be explicitly decoded using Android MediaExtractor and MediaCodec byte-buffer output on a separate bounded worker. The native source is the existing validated diagnostic capture ID, never an arbitrary JS file path. A complete result requires input and output EOS, a unique output timestamp for each submitted sample, matching count, unchanged file identity/size, foreground ownership and deadline; otherwise no completed proof. Maximum 32 MiB, 10 seconds and 600 samples, 12-second cooperative loop budget; native resource guard, cancellation token, Activity pause/destroy and camera-start cancellation. Vendor codec creation/stop may still block beyond the loop budget; no extra status-worker queue. The UI stores bounded historical proof only after exact ID, bytes, dimensions and count validation; proof remains distinct from image quality, audio, WebM and all-mode coverage. Explicit single action only, no automatic camera or renderer. CI #1924 SUCCESS, web/Android APK/AAB passed, release skipped; package 47 pending. Report format updated in AGENTS2 per owner.


### 2026-12-01: package 48 — private WebM decode and native MP4 coverage
An explicit selected WebM action streams the existing VP8 output through 128 KiB chunks into a separate private cache staging instance of DiagnosticDownloadWriter, with exact offsets/size, expiry, cancellation generation, foreground and native safety checks. Finish uses the existing bounded MediaCodec worker contract rather than public Downloads; no user storage permission, new export, or publication. Staged file is deleted on completion/error/expiry; Android process death may leave cache files for OS cleanup. MP4 and WebM share the decoder lock and exact unique-PTS/EOS validation; unexpected output PTS cannot complete even at EOS. WebM allows missing container duration but limits timestamp span, 600 samples and file bytes. Separate historical WebM evidence retains exact output identity; the banner now counts full MP4 proof only for matching durable planned captures and remains visible for incomplete MP4 coverage. No claim of image quality/audio or complete WebM coverage in the banner. CI #1925 passed all required stages; new CI pending.


### 2026-12-01: package 49 — archived MP4 and linked full decoder coverage
Explicit selected-mode continuation reuses the exact journal-linked imported MP4 and current WebM, skipping historical completed decoder stages. Latest native MP4 uses the existing direct source; archived imported AVC MP4 is streamed privately using the existing chunk transfer with a 32 MiB private limit, separate from 16 MiB Downloads/WebM. Decoder accepts AVC or VP8 only for the requested format. The UI stops on incomplete stages, retains confirmed evidence and never silently captures or renders. Full MP4, WebM and linked-chain historical coverage are computed separately; both full proofs must refer to the same capture and current export. Banner stays until linked coverage, sampled coverage and publication counts are complete. Lightweight WebM evidence reader avoids loading renderer in Camera. Tablet diagnostic plan uses two columns only in single-pane windows from 760px; no new observers. CI #1926 SUCCESS 1253/1253, TypeScript, SPA, WebView69, sync, APK/AAB; release skipped. Package 49 pending; no physical or visual claim.


### 2026-12-01: package 50 — resumable native high-speed plan and anonymous decoder coverage
Current declared constrained Camera2 modes have separate pending/retry/recorded statuses; only exact explicit head/tail MP4 evidence with the highSpeedTimingVerified marker qualifies. Old generic records remain readable but cannot certify this new stage. The next pending mode is selected explicitly, then the existing manual high-speed start requires consent; no automatic recording or camera substitution. The selection is revalidated after resource checks and duplicate stop is rejected. Anonymous offline passport now includes high-speed practical statuses and exact linked full decoder aggregate counts, without IDs, paths or raw proof records. Diagnostic observation reads no longer import the editor/export renderer for report generation. Tablet/fold high-speed controls wrap and use bounded touch targets, phone layout unchanged. CI #1927 SUCCESS, web/Android APK/AAB passed; package 50 pending. No claim of high-speed all-frame decoding, audio/image quality or physical UI verification.


### 2026-12-01: package 51 — actual named encoder trial
CI #1928 passed 1260 unit tests but failed TypeScript exactOptionalPropertyTypes in two new test fixtures; omit optional marker instead of explicit undefined. Downgraded historical high-speed rows also omit the marker, retaining unknown status. New explicit encoder probe uses saved declaration rows, deduplicated by exact named codec/MIME/size/FPS, limited to direct planar/semiplanar YUV, even dimensions up to 1080p area and 24–60 FPS. Native MediaCodec encodes four synthetic frames, checks output format, one matching PTS per frame, both EOS and nonempty bytes. Shared decoder worker/lock, cancellation and resource checks; no camera, audio, file or muxer. Unknown/unsupported direct input remains unconfirmed, no false camera recording or HDR claim. Historical results persist separately, user selects next untested mode; anonymous report omits codec name. Existing adaptive controls reused. Local checks NOT RUN; new CI pending.


### 2026-12-01: package 52 — bounded UHD encoder continuation and accessible clip navigation
CI #1929 SUCCESS 1263/1263, TypeScript, SPA, WebView69, sync, APK/AAB and verification; release skipped. Named synthetic YUV probes accept actual declared even dimensions up to 3840x2160 area, 24–60 FPS, with 64-bit bitrate calculation capped at 40 Mbps. UHD and subsequent batch stages require known safe resource signals, explicit consent and a fresh declaration before each trial. A batch of at most three unique unfinished modes stores each success, stops on a failure or safety change, and skips previously confirmed modes. Still no Camera2 recording or image-quality proof. Editor tablet/fold workspace gains a chronological clip selector and previous/next clip actions that pause and seek to the selected clip, scroll only the timeline, preserve media and tracks, and accept keyboard/assistive click activation. Compact phone layout unchanged. No extra polling or media mounts. Package 52 CI pending; no physical UI claim.


### 2026-12-01: package 53 — actual sequential export of edited clips
CI #1930 SUCCESS 1266/1266, TypeScript, SPA, WebView69, sync, APK/AAB and verification; release skipped. Existing 2–8 clip local VP8/Opus 720p30 single-lane hard-cut renderer now supports per-clip validated speed 0.25–4x, crop, horizontal position, scale, opacity and existing color presets via the shared single-clip planner. Duration and source seek remain distinct. The canvas applies the selected transformations and multiline title backgrounds/fonts at timeline time. Original plain hard-cut contain-fit is preserved. Unsupported reverse, arbitrary color adjustments, gaps, overlaps, muted/hidden lanes, separate audio and transitions still fail explicitly; long titles that would be truncated are rejected. A decoded frame is required and painted before recording/resume, resources cleaned up, early recorder errors observed and per-clip loading included in watchdog. No extra decoder, camera or media-store writes. Package 53 CI pending; no runtime or frame-accurate audio splice claim.


### 2026-12-01: package 54 — real basic transition rendering and precise crop regression
CI #1931 FAIL 1268/1269: Canvas draw coordinates differed only by floating-point rounding (~1e-13 px). Corrected the regression to assert exact source rectangle and destination values within 1e-8 px; no production geometry change. Sequential export now accepts exact adjacent transition IDs on the same lane for six existing centered editor effects (dissolve/dip, fade, flash, white, desaturation, dim). Duration remains unchanged, clip transforms and opacity are combined with transition filter/opacity, titles remain outside video effects. No second decoder or new audio pipeline; unsupported transitions, invalid links, duplicate boundaries and excessive duration fail instead of being silently dropped. This matches the current single-source preview effect model, not a two-source crossfade. Existing speed/crop and hard cuts retained. New CI pending; separate audio, other transitions, reverse and multi-lane composition remain unfinished.


### 2026-12-01: package 55 — 2D transition and separate audio export
CI #1932 failed to parse editor-sequential-render.ts due to an extra closing brace; 1256 tests ran successfully but two suites did not load; TS/SPA/APK/AAB skipped. Removed only the stray brace. Sequential renderer now maps 26 existing centered single-source effects (six basic plus twenty motion/filter/shape/2D tilt/fold effects), with saved/restored Canvas transformations and masks; titles remain outside video effects. Four perspective effects remain unsupported. Real separate sound export uses at most three audible source clips, normal forward speed, exact trim, within video duration. Bounded source decode using existing memory guard and 24 MiB retained PCM cap; repeated source IDs share a buffer. Actual buffer slices are scheduled per video segment, stopped on recorder pause/switch, and drift over 250 ms aborts rather than silently producing desynchronized output. Muted video uses a gain node, detached source IDs suppress attached audio just as preview does. No changes to source files, existing camera or project format. Multi-video lanes, reverse/rate-changed separate audio and four 3D transitions remain open. Canvas geometry approximates existing preview; no claim of device-level audiovisual timing. Package 55 CI pending.


### 2026-12-01: package 56 — camera inventory distinction and nonoverlapping multi-lane export
CI #1933 SUCCESS, 1278/1278 tests, TypeScript, SPA, WebView69, sync, APK/AAB and verify PASS; public release skipped. Sequential local WebM renderer now accepts consecutive video clips on different visible lanes with per-lane mute, same source loader and no additional video decoder. Gaps/overlaps, hidden video lanes and cross-lane transitions remain rejected; actual multi-layer composition is still open. Camera diagnostics distinguishes unique enumerated public Camera2 IDs, groups with declared physical members, unique member IDs and members separately listed as public, never infers total optical lenses or current openability. Duplicate public IDs are ambiguous, omitted from diagnostic controls, stabilization batches, high-speed and normal recording candidates; no substitution. Current passport observations no longer credit removed IDs (legacy passports without active list retain historical display). Anonymous report adds aggregate inventory counts with no raw IDs. Camera catalogue cards wrap inside measured fold panes and use two columns on wide single-pane tablets. No new observers, camera accesses, project storage schema or Astra changes. CI pending. Formal C/F/T indices unchanged until direct acceptance evidence.


### 2026-12-01: package 57 — actual logical camera member observations and extended audio sequence
CI #1934 SUCCESS 1284/1284, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS; unsigned artifacts, release skipped. Stabilization preview preflight now requires an independently enumerated public camera ID; logical camera characteristics supply a membership set, and Android 10+ actual matching CaptureResult LOGICAL_MULTI_CAMERA_ACTIVE_PHYSICAL_ID contributes only known member IDs, per-frame counts or unknown. No new camera session or forced lens selection. Persist only bounded count-consistent observations; current catalog reconciliation drops removed member identity into unknown; anonymous export includes counts only. Adaptive cards show local observed members and limitations. Sequential audio accepts up to eight clips while retaining max three simultaneous separate clips and the existing 24 MiB PCM guard. No reverse/pitch-altered audio, no 3D effect or overlapping video compositor added. Formal C/F/T indices unchanged; new CI pending; no claim of hardware lens switching certification. Astra paused.


### 2026-12-01: package 58 — perspective mesh and actual preview buffer evidence
CI #1935 SUCCESS 1288/1288, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS, release skipped. Existing four perspective transitions (flip, flipV, cube, swing) now render on the same Canvas as a bounded eight-strip, sixteen-triangle affine approximation of the existing CSS single-surface preview. No new decoder, pixel readback, or multi-layer compositor. Perspective distance bounded against singularities; edge-on face not drawn; crop and other effects preserved, titles outside the transform. Actual YUV ImageReader buffers are validated for requested dimensions, YUV format, nonempty planes and positive unique timestamp; exact matching CaptureResult timestamps counted, with no pixel retention or timestamp export. Existing 7s/12-result probe bounds remain; finish after at least three matching results and an image match or reaching result cap. No image match is not a failed stabilization claim, and no image quality/encoded file claim. Validated separate counts persist in existing store and anonymous report; adaptive cards wrap. Formal C/F/T indices unchanged. Astra paused. New CI pending.


### 2026-12-01: package 59 — bounded real two-layer video export
CI #1936 SUCCESS 1292/1292, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS, release skipped. Sequential export now accepts two visible video clips on different lanes with exactly the same start and speed-adjusted duration; lower lane is painted first, upper lane second using existing crop/opacity/scale/look, titles once above both. Single-source segments remain unchanged. The optional second source is loaded from the existing per-media persistent loader, uses its own video element and audio gain, bounded source/seek/decode deadlines, at most 1080p source area per layer, one shared Canvas/recorder. Both pause/restart together; drift >250 ms fails rather than saving false success. The second source URL is released before the next load and all tracks/context are released at finish. Partial overlap, third layer, hidden video, transition projects containing overlaps and arbitrary color/reverse are still explicitly rejected. Real device-level synchrony not established by unit tests. No new camera, Astra or device layout changes. CI pending.


### 2026-12-01: package 60 — partial video overlap and resumable actual-image diagnostic
CI #1937 SUCCESS 1294/1294, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS, release skipped. Overlapping video projects are now divided at exact start/end boundaries; each interval selects up to two different visible lanes, computes source trim from original speed and timeline offset, preserves effects/mute and uses the existing bounded one/two-decoder renderer. No gaps, same-lane overlap, third layer, intervals shorter than 0.25s or transitions in overlapping projects. Nonoverlap path retained; recorder starts/resumes after play promises resolve, and no fixed 25ms early cut. This still uses pause/load/seek at each interval, not continuous sample-accurate composition. Diagnostic continuation can separately target modes without matched actual YUV buffers, independent of legacy CaptureResult evidence. Stored confirmed image evidence is not overwritten by a weaker repeat. UI reports two separate coverage counts and adapts the action controls to fold/tablet panes; same existing consent, four-session limit, safety and cancellation. No Astra change. Formal C/F/T indices unchanged; CI pending.

### 2026-12-01: package 61 — lane-scoped transitions and targeted preview continuation
CI #1938 SUCCESS 1297/1297, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS, release skipped. Overlapping projects now accept a transition only at the exact cut of unique adjacent clips on the same lane, with duration bounded by the original clips. Windows carry their lane only in overlap projects and are filtered per painted layer; titles remain above both. Conflicting windows on one lane are rejected; no additional decoder, no gap, third layer or same-lane overlap support, no sample-accurate claim. Preview trial planning adds advertised YUV HD/FHD 24/25/50 fps only when the exact resolution and AE upper limit are declared; native preflight remains mandatory and no video is recorded. CameraDiagnostics permits choosing one current public camera for either sensor or actual-image continuation, clears choice on device refresh, retains global coverage counters and safety/cancellation/batch limit. The labelled select spans the existing fold/tablet action grid and does not change phone camera layout. Three new unit cases; local checks NOT RUN, CI pending. Formal C/F/T indices unchanged; Astra paused.

### 2026-12-01: package 62 — bounded Full HD output and exact preview mode continuation
CI #1939 SUCCESS 1300/1300, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS, release skipped. Common WebM output size validation now accepts VP8/Opus 720p and 1080p, 30 FPS; adds 4:3 and 4:5, preserves former 720p dimensions, uses even canvas sizes up to 2.21M pixels. Both editor render paths use that validator. Codec support is still checked at runtime, no 4K or different codecs claimed, original export path unchanged. Two-video decoder limits unchanged. CameraDiagnostics permits choosing the exact advertised width/height/FPS for the selected public camera; the same selector filters both counts and actual pending execution, stale selection never substitutes a different mode, changes to camera/catalog reset mode. Existing consent/resource guards and four-session limit remain. Mode selector stays within a fold pane and pairs with camera selector on wide nonseparating tablets. Durable stabilization observations now retain up to 256 rows with a bounded 512000-character JSON budget; write trims oldest rows before storage to avoid a self-invalidating payload; anonymous export uses same row limit. No new pixel retention or hardware success assertions. Three new tests; local checks NOT RUN, new CI pending. Formal C/F/T indices unchanged; Astra paused.

### 2026-12-01: package 63 — explicit local render configuration and expanded preview trials
CI #1940 SUCCESS 1303/1303, TypeScript, SPA, WebView69, sync, APK/AAB/verify PASS, release skipped. Shared WebM config accepts VP8/VP9 with Opus, 360p/720p 24/25/30/48/50/60 FPS and 1080p up to 30 FPS. Both renderers query the exact MIME, use requested captureStream rate, scale draw pacing, pass optional audio bitrate target and request/verify an optional 44.1/48 kHz AudioContext mixing rate; encoded-file cadence/bitrate and Opus file sampling frequency are not guaranteed by these settings. Output remains bounded, no 2K/4K or other codecs. Original download is explicitly separate from render in EditorTab; legacy internal callers preserve previous automatic original semantics. Render of untouched video honors selected settings. Compatible WebM button is explicit; old presets remain intact, UI includes 4:3/4:5 and explains limits. Settings grid wraps in fold and uses two columns on sufficiently wide single-pane tablets. Camera plan includes declared lower YUV resolutions 640x480/854x480/960x540 at exact advertised AE upper rates, not synthetic video proof; existing consent/resource/session limits unchanged. Three new unit cases, dynamic pacing/decoded-frame contracts updated. Local checks NOT RUN, new CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 64 — bounded manual color export and fair preview continuation
CI #1941 FAIL 1304/1306: stale fixed-30 captureStream assertion and one-mode expectation after low-resolution expansion. Updated assertions preserve exact dynamic FPS and distinguish confirmed 30 FPS from pending 60 FPS; other safety assertions unchanged. Last successful #1940. Editor preview and export share the 17-sample tone table. Export processes actual cropped decoded pixels in one reusable scratch Canvas using sRGB channel gain, saturation, hue and interpolated tone LUT before preset/transition/opacity/title compositing. All 13 controls are validated in [-100,100]; untouched color skips readback. Color budget at most 1M output pixels across corrected layers and 30 FPS, scratch released in finally; numerical rounding may differ from SVG preview. Perspective mesh accepts CanvasImageSource. No full-resolution/high-rate color guarantee. Diagnostic pending trials order by least attempts within current mounted catalogue; exact selection preserved, hotplug clears attempt history, existing native safety/consent/four-session limits stay. Counts remain based only on genuine observations, with per-camera counts and per-mode image status; fold/tablet select labels stay bounded. Five new tests and two updated contracts; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 65 — conditional MP4 render and available-camera preview continuation
CI #1942 FAIL 1310/1311: SVG +90-degree hue rotation of red yields clipped RGB (0,91,0), corrected exact test expectation; last successful #1940. Both existing render paths accept exact H.264/AAC MP4 MIME only if MediaRecorder supports it; no fallback. Output type and suffix follow container, actual declared recorder container and leading EBML/ftyp bytes checked under a cancellation-aware deadline before download; no full track inspection or measured encoded cadence. Existing WebM formats and resource limits retained. Explicit MP4 Full HD preset in export panel, old settings untouched. Diagnostics filters known unavailable public cameras out of batch execution without removing them from pending evidence, keeps unknown eligibility, reuses computed coverage/pending keys and labels unavailable cameras. Fold pane settings grid is single-column, tablet selectors bounded. Four new tests; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 66 — bounded high-resolution render and low-light preview modes
CI #1943 SUCCESS 1315/1315, TS/SPA/WebView69/sync/APK/AAB/verify PASS, release skipped. Both real local render paths now accept 2K/4K 24/25/30 FPS with existing exact MIME support checks, even dimensions, 2560/3840 long-edge cap and 16:9 2560x1440/3840x2160; non-overlapping timeline only, max 60/30s, 18/24Mbps maximum, estimated payload below 90% of 96MiB and actual recorder chunks capped at 96MiB. Existing 720p/1080p limits and manual-color limits preserved, no guaranteed actual hardware encode/quality or sample-accurate cadence. Explicit 4K MP4 preset. Camera diagnostic plan includes declared YUV 640x480, HD and FHD with exact 10/15/20 AE upper limits; selected execution counts exclude unavailable cameras but evidence totals do not, notice clarifies pending state, adaptive controls remain inside fold/tablet bounds. Two new tests; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 67 — speed-aware separate audio and live preview availability
CI #1944 SUCCESS 1317/1317, TS/SPA/WebView69/sync/APK/AAB/verify PASS, release skipped. Separate decoded audio clips now accept finite forward 0.25–4x speed. Timeline duration is source trim divided by speed; overlap budget uses timeline ends; scheduled AudioBufferSourceNode receives playbackRate and source-relative offset/duration for each video interval. Preview separate audio uses natural pitch shift where preservesPitch is supported, same behavior described in export UI; attached video sound unchanged. No pitch-preserving time stretch or reverse audio claimed. Existing decode/24MiB/8 clip/3 simultaneous limits remain. Preview planning includes only declared common small, 4:3 and square YUV sizes at exact advertised AE rates, with a Set of confirmed mode keys replacing repeated scans. Availability callback maintains live ref, resets on devicechange, batches skip known busy lenses both before and after safety await, maximum four actual attempts; no unavailable mode counted as verified. Fold/tablet labels and error wrapping bounded. Four new tests and updated invalid-speed checks; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 68 — reverse audio export, hidden video lanes and fair camera scheduling
CI #1945 tests/TS/SPA/WebView69/sync PASS, final Android build pending at read time; last complete #1944. Separate reverse audio uses an independent reversed PCM buffer per unique media ID, accounts for original plus reversed buffer in 24MiB cap, schedules reversed source offset from full buffer duration minus trim end plus speed-adjusted elapsed source time. Originals untouched. Reverse audio preview still silent with explicit inspector notice; reverse clip split now preserves actual order. Hidden video lanes retain decoding/clock and source audio ownership but skip Canvas drawing/color and preserve titles; still bounded to two active decoders and no reverse video. Diagnostic trial priority is least attempted then per-camera rank, stable within ties, preserving exact selections and live safety checks; fold/tablet labels remain bounded. Three new tests, updated assertions; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 69 — bounded reverse audio preview and vendor YUV modes
CI #1946 SUCCESS 1324/1324, TS/SPA/WebView69/sync/APK/AAB/verify PASS, release skipped. Near-playhead reverse separate audio uses temporary interleaved reversed PCM16 WAV from original decoded bytes; export Float32 path unchanged. Up to three mounted clips, each 8MiB combined original/decoded/output budget, guarded read/decode, close AudioContext, abort and revoke URL on teardown; playback follows reversed trim and speed via existing audio sync, visibility pauses it, inspector reports preparation/failure. Not a full longform reverse engine; video reverse export and pitch preservation still open. Camera planner adds deterministic vendor-declared even YUV sizes within FHD bounds and exact AE upper 10–60 FPS (up to 64 additional candidates per profile), native preflight and four-session safety remain. Grouped image status options shorten labels on fold/tablet while preserving exact keys. Four new unit cases, two static contracts expanded; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 70 — bounded reverse video export and stronger evidence retention
CI #1947 FAIL 1327/1328: stale direct audio-map assertion updated to require both reverse and regular audio branches, original decoder deduplication intact. Last successful #1946. Single reverse video clip render samples actual decoded frames by forward-order seeks, stores them in reverse output order with composited edits/titles in an ImageData buffer capped at 48 MiB; 360p 24–30 fps, max 3s subject to byte budget and source <=FHD. Uses selected MIME and reverse decoded PCM for unmuted attached audio, fails explicitly if decoder unavailable, cancels on hidden/pagehide/abort/deadline, verifies container, frees resources. No multi-clip reverse, longform or measured encoded fidelity claim. Diagnostic retention cap increases to 512 rows/768000 chars, eviction prefers old contexts and weaker observations before current matched image proof, warning when catalogue exceeds capacity, no proof inflation. Three new unit cases, static contract updated; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: Actions download visibility
The Android build keeps the existing required checks and persistent signing policy. After upload-artifact succeeds, the workflow uses its actual artifact-url output to publish a prominent Russian download link in the run Summary for signed and unsigned archives. Unsigned files are explicitly CI-only and cannot be installed; GitHub login is required for artifact downloads. The existing signed Release direct APK path remains gated on persistent signing and verification. No temporary key or external artifact mirror added. CI #1948 confirmed package 70; changed workflow CI pending.

### 2026-12-01: package 71 — restored diagnostic selection and accessible adaptive controls
CI #1949 failed one stale unsigned-summary assertion (1330/1331); contract requires both signed/unsigned summary branches and actual upload-artifact URL, preserving release signing gate and signature checks. Last successful #1948. Dialog activation uses a stack so only the upper dialog handles Tab/Escape/focus containment; cleanup restores parent focus. Tablet layout falls back to compact controls when actual VisualViewport scale exceeds 1.15, via existing measurement; real folds take precedence. Explicit diagnostic camera/mode selection persists with local camera passport context, survives Activity recreation, and missing selections never silently broaden to other cameras/modes; consent and resource checks unchanged. Single reverse video accepts 720p for very short clips within existing 48MiB frame budget and samples the midpoint of the actual final partial interval. Seven new tests, local NOT RUN, CI pending. No hardware certification, no persistent signing key, no formal C/F/T credit. Astra paused.

### 2026-12-01: package 72 — reverse video with independent sound and paged diagnostic evidence
CI #1950 SUCCESS 1338/1338, TS/SPA/WebView69/sync/APK/AAB/verify and download Summary PASS, unsigned artifacts. Reverse render accepts a single reverse video with separate forward/reverse audio, uses existing audio planning and shared bounded decoder, honors mute and detached ownership without duplication, and stops destination tracks on cleanup. Video remains short 360p/720p within 48MiB frames, no transitions or multiple video clips. Local diagnostic attempt history persists separate sensor/image counters with passport context, capped 2048 rows per kind and 384000 chars, cleared on hotplug; counters affect priority only and never prove image/recording. Per-camera evidence is grouped once and rendered six observations per page, all entries reachable with accessible navigation in fold/tablet/phone panes; no journal deletion. Three new unit tests, local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 73 — short mixed-direction timeline, exact camera quick probe, editor selection recovery
CI #1951 SUCCESS 1341/1341, TS/SPA/WebView69/sync/APK/AAB/verify PASS, unsigned artifacts. Mixed forward/reverse contiguous video timelines now reuse the bounded frame buffer and existing sequential planner/transition model. Frames sample global interval midpoints and decode one original at a time in ascending source order; all source and independent audio use bounded PCM and exact direction/trim with detached ownership. Existing 48MiB/3s/360p–720p limits remain; no gaps, overlapping reverse video, longform or hardware fidelity claim. Quick per-camera stabilization uses current exact selection or a declared pending mode instead of fixed HD30, refuses stale/unavailable choices, confirms the actual configuration before native capture, maintains lease and safety. Editor project metadata persists unique transition/overlay selections across recreation; missing/ambiguous IDs discarded, no media or recording state persisted. Camera card actions wrap in measured panes. Three unit tests added; local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-01: package 74 — reverse two-layer composition and diagnostic mode controls
CI #1952 tests 1344/1344 PASS, TypeScript TS2367 on live availability after await; fresh getter preserves both checks. Last successful #1951. Reverse timeline reuses existing validated interval planner for up to two different lanes, reconstructs each reverse trim from original boundaries, decodes lower and upper layer sequentially into the same bounded frame array, draws titles once and schedules original audio once per clip rather than per interval. No gap/third layer or longform, 48MiB/3s/360p–720p/24–30 FPS limits retained. Physical member summary counts distinct valid actual sensor modes per currently declared ID, no inferred independent camera recording. Selectable MediaCodec declaration queries use exact width/height/FPS and reject mismatched replies; actual encoder probes remain separate. Editor pin preferences persist as booleans, short or measured fold panes override sticky geometry without losing preference. Four new unit cases; local NOT RUN, CI pending; C/F/T unchanged, Astra paused.

### 2026-12-01: package 75 — preserve reverse timeline gaps and fresh encoder probe candidates
CI #1953 SUCCESS 1348/1348, TS/SPA/WebView69/sync/APK/AAB/verify PASS, unsigned artifacts. Sequential planner accepts gaps only with explicit reverse-path flag, retains original interval positions and rejects transitions across gaps. Reverse renderer fills gap sample slots with actual black Canvas frames and titles, independent audio retains timeline positions; no decoder opened for an empty interval. Existing normal renderer unchanged, existing short reverse frame budget and two-layer limit remain. Exact fresh MediaCodec declarations augment bounded practical candidates; before each actual probe query fresh width/height/FPS and exact codec identity, retain consent and safety, abort/clear live plan on hotplug without deleting proof. Anonymous report includes candidate coverage without codec names. Existing geometry observer uses actual visible height for short-window sticky controls, camera card shortcut focuses/scrolls existing selector. Three added tests and existing integration checks extended; local NOT RUN, CI pending. Formal C/F/T unchanged, Astra paused.

### 2026-12-02: package 76 — windowed reverse rendering and restored encoder candidates
CI #1954 SUCCESS 1351/1351, TS/SPA/WebView69/sync/APK/AAB/verify PASS, unsigned artifacts. Reverse plans support 12s SD/6s HD at 24–30 FPS, partition exact global frame indices into windows limited to 3s and 48MiB including one extra replacement frame. One recorder acknowledges start/pause/resume; decode next window only while paused, reschedule bounded audio at exact original timeline interval, discard previous frame array, verify output container. Existing 32MiB file limit, 180s watchdog, cancellation and cleanup. No hardware or sample-accurate splice claim; all source audio must remain within existing PCM limit. Current-context declared encoder candidates cached separately from actual synthetic proof; exact fresh query replaces old modes at that configuration, hotplug/unmount discards stale async results and clears live candidates, native trial revalidation retained. Fold workspace intersects shell vertically and horizontally; measured visible width/height exposed separately for scrolling modal bodies without resizing camera surface or overwriting hinge geometry. Three tests plus updated budget/viewport contracts, local NOT RUN, CI pending. C/F/T unchanged, Astra paused.

### 2026-12-02: package 77 — bounded Full HD reverse and independent visible axes
CI #1955 SUCCESS, mandatory web and Android checks PASS, Release skipped. Reverse export now accepts 1080p up to 3s at 24–30 FPS, retaining the existing 48MiB frame-window budget including replacement frame, 32MiB file cap, cancellation, 180s watchdog, exact MIME and manual color restrictions. No hardware fidelity claim. MediaCodec query choices add exact 24/25/30/60 FPS SD, portrait and standard sizes; queries do not prove compatibility and actual trials still require fresh declarations and consent. Fold visible bounds validate horizontal and vertical VisualViewport independently, retaining valid restrictions while the other axis is temporarily invalid. Physical hinge and camera layout unchanged. Three new unit cases, one updated. Local NOT RUN, CI pending; formal C/F/T unchanged, Astra paused.

### 2026-12-02: package 78 — longer bounded reverse, fair encoder continuation and viewport panning
CI #1956 SUCCESS on package 77. Reverse workloads now permit 24/12/6 seconds at SD/HD/FHD and 24–30 FPS, respectively, subject to a preflight estimate below 90% of 32MiB and actual 32MiB cap. Existing 48MiB per-window frame budget, source decode/color limits, cancellation and watchdog unchanged. Exact practical encoder candidates are ordered by least prior actual attempts (bounded 256 local entries in passport context); failure still stops the consented batch, later consent can advance other candidates. History is not proof, hotplug clears scheduling history only. Non-fold modal bodies use clamped actual visual viewport offsets and sizes for pan/zoom without touching camera or hinge geometry. Two new tests and extended existing contracts. Local NOT RUN, CI pending; formal C/F/T unchanged, Astra paused.

### 2026-12-02: package 79 — forward timeline gaps, independent camera discovery queues and shell-relative dialogs
CI #1957 SUCCESS on package 78; all mandatory steps and artifacts PASS, Release skipped. A forward-only timeline with an actual leading/interior gap now uses the same bounded windowed renderer with black frames, titles and source-aligned audio; contiguous forward projects retain the existing sequential path. Existing 24/12/6s, 48MiB frames, 32MiB file and source Full HD limits remain. CameraDiagnostics uses independent serialized WebView and Camera2 discovery queues with one trailing refresh, rejecting stale responses and ambiguous WebView IDs. On failure the affected list is cleared, without changing other results or recording ownership. Non-fold fixed dialogs are positioned relative to the actual transformed shell intersection with VisualViewport instead of absolute browser offsets; actual hinge/camera geometry unchanged. Three new tests, updated production queue contract. Local NOT RUN, CI pending. Formal C/F/T unchanged, Astra paused; no claim of complete longform rendering.

### 2026-12-02: package 80 — trimmed reverse PCM, bounded metadata and adaptive confirmations
CI #1958 SUCCESS on package 79. Reverse PCM copies only the sample-aligned trim and preserves fractional source offsets; matching media/range pairs share the reversed copy. Original buffers, complete-source decode safety and aggregate 24MiB cap stay intact. Camera catalogue reads and MediaCodec declarations have 5s bounded waits, diagnostic resource reads 2s. Late catalogue replies cannot replace newer results; an explicit exact fresh declaration removes obsolete candidates without deleting historical evidence, while mismatched/incomplete replies do not remove them. Native trials remain gated and consented. Settings confirmation joins existing visible shell bounds outside measured fold panes; fold placement and camera ownership unchanged. Four tests, local NOT RUN, CI pending. Formal C/F/T unchanged, Astra paused.

### 2026-12-02: package 81 — short layer intersections, declaration batches and shell-relative fold top
CI #1959 failed TypeScript TS2352 in a test AudioBuffer mock after 1366/1366 unit tests passed; corrected explicit mock cast without altering assertions. Windowed renderer now accepts short sub-.25s intervals between two tracks, including forward-only timelines, exact sample positions and independent audio; continuous renderer retains original limits, same-track/triple overlap rejected. Existing duration/size/source caps remain. MediaCodec metadata-only batch queries up to four distinct exact modes sequentially, counts completed declarations separately from real evidence, accepts exact empty replies, ignores mismatched/failed responses, stops on cancellation/hotplug/recording/hidden and never opens camera or microphone. Session query count is not persisted proof. Fold fixed modal top is shell-relative; actual fold evidence and camera placement stay unchanged. Three new tests, local NOT RUN, CI pending. Confirmed baseline #1958; Astra paused.

### 2026-12-02: package 82 — bounded 2K / higher-rate window export and actual Camera2 declaration options
CI #1960 SUCCESS on package 81, mandatory web and Android checks PASS, Release skipped. Windowed render accepts 2K up to 3s at 24–30 FPS with one active layer, corresponding bounded source pixel area, and SD/HD 48/50/60 FPS at half the prior duration caps (12/6s). Existing 48MiB frame budget, 32MiB file cap, color restriction, watchdog and exact codec checks remain; requested FPS is not measured encoded FPS. MediaCodec query options include actual unambiguous public Camera2 sizes and compatible declared sensor rates within existing bounds; these are queries only, not recording evidence. Failed declaration attempts rotate behind less-attempted pending modes, reset on hotplug, proofs unchanged. Declaration actions use a two-column single-pane tablet layout and one measured fold pane with wrapping. Three new tests, existing 4K rejection retained. Local NOT RUN, CI pending; formal C/F/T unchanged, Astra paused.

### 2026-12-02: package 83 — audible timeline tails and resumable declaration metadata
The windowed renderer extends the timeline through valid unmuted independent audio after the final video frame, painting black frames with title overlays and preserving original audio positions. Muted audio does not extend the output. Single reverse projects with audio tails use the general window plan; ordinary contiguous rendering and all existing workload limits remain unchanged. Exact declaration queries retain a bounded 256-entry context-scoped timestamp history for up to 24h between mounts; empty exact responses are metadata only, not recording proof. Hotplug/manual reset clears metadata progress but not practical proof; fresh declaration remains required before consented trials. Reset action fits existing tablet/fold grid. Two tests, local NOT RUN, CI pending; #1961 in progress at start, formal C/F/T unchanged, Astra paused.

### 2026-12-02: package 84 — larger clip plans, closing title cards, lens-scoped metadata and medium tablet editor
CI #1962 SUCCESS on package 83. Sequential video and independent audio planning accepts up to 16 clips each, combined 32 items in sequential plans, same three independent concurrent audio clips and existing decoder/PCM/workload limits. Windowed plan extends black video to exact final title-card end without inventing audio. Explicit public Camera2 ID narrows encoder queries to sensor-declared size/rate requests; unavailable/ambiguous IDs yield no choices. Practical modes are filtered by exact query key, not attributed to physical camera evidence, with existing consent and safety gates. Same mounted editor workspace uses medium landscape tablet two-column layout 960–1099 CSS px with full-width timeline and bounded tools scrolling, no separating-hinge change. Four new tests and extended audio clip test; local NOT RUN, CI pending. C/F/T unchanged, Astra paused.

## 2026-12-02 — постоянный график готовности, включая новые чаты (указание владельца)
**Уточнение владельца от 02.12.2026: сквозная нумерация графика.** Сначала отсортировать направления, затем присвоить видимые номера строк подряд от 1 до N (для MULTI-CAM POV сейчас N=6; если направлений 24, то 1–24). При изменении места направления номер строки меняется. Не показывать старые номера задач вместо порядковых номеров строк и не добавлять вторую нумерацию в график. Внутренние ID направлений, ссылки, история, проценты, состав и пауза Astra остаются неизменными. Это уточнение отменяет все прежние требования сохранять исходные номера именно в видимом графике; действует и в новом чате.

**Обязательно в каждом отчёте, в том числе после перехода в новый чат:** сначала прочитать AGENTS2.md, актуальную точку PROGRESS.md и ARCHITECTURE.md рабочей ветки; без повторного запроса владельца воспроизвести единый компактный горизонтальный график именно направлений MULTI-CAM POV. Не копировать названия направлений с присланного образца другого приложения.
- Все направления сохраняются навсегда в графике, включая полностью завершённые. Внутренние ID сохранять только для учёта; видимые номера строк назначать после сортировки. Сначала подтверждённые 100% (название, процент и тонкая полоса зелёные), затем остальные активные направления строго по убыванию актуального процента; при равенстве — по исходному номеру. Предварительные 100% не окрашивать зелёным до подтверждения.
- На каждой строке: порядковый номер 1–N после сортировки, название, справа процент и прирост именно за текущий пакет (зелёный «+…%», при отсутствии прироста «0»), под названием одна тонкая горизонтальная полоса пропорционально готовности. Незавершённая полоса нейтральная серо-синяя, фон нейтральный. Не заменять график длинным текстом, круговой диаграммой или историей роста. Не скрывать завершённые строки.
- Пока ChatGPT Astra (внутренний ID №4) на паузе, сохранять его отдельной последней строкой в том же блоке: 91,70%, прирост 0, отметка «пауза». Остальные пять активных сортируются как выше; после явного возобновления Astra сортируется на общих основаниях. Под графиком количество завершённых активных направлений и отдельно индекс двух первоначальных ТЗ. Предварительные проценты отмечать звёздочкой и указывать подтверждённое значение.
- Вверху отчёта коротко выполненная работа, сборка, результаты/блокеры. Последняя строка — MULTI-CAM POV и ссылка GitHub. При невозможности цветного рендера использовать те же строки с горизонтальными текстовыми полосами и явной отметкой готовности; порядок и все значения сохранить. Правило применяется независимо от лимита и смены чата. Это правило уточняет только оформление, не меняет план разработки, проценты, паузу Astra и правила подтверждения.

### Актуальный образец графика MULTI-CAM POV (подтверждённая база CI #1963)
Полосы в отчёте рисовать тонкими; следующие текстовые полосы — переносимый образец для Markdown. Все значения ниже подтверждены на момент записи, прирост за изменение документации равен нулю.

| Направление | График готовности | Готовность | Прирост |
|---|---|---:|---:|
| 1. Баги и оптимизация | ▰▰▰▰▰▰▰▰▰▰ | 99,95% | 0 |
| 2. Обнаружение камер | ▰▰▰▰▰▰▰▰▰▱ | 94,19% | 0 |
| 3. Полная диагностика камер | ▰▰▰▰▰▰▰▰▰▱ | 87,25% | 0 |
| 4. Раскладушки и мультидисплей | ▰▰▰▰▰▰▰▰▱▱ | 80,56% | 0 |
| 5. Android-планшеты | ▰▰▰▰▰▰▰▰▱▱ | 77,78% | 0 |
| 6. ChatGPT Astra — пауза | ▰▰▰▰▰▰▰▰▰▱ | 91,70% | 0 |

Завершено 0 из 5 активных. Индекс первоначальных C/F: 87,97%. В следующих отчётах обновлять значения по факту и переставлять строки, не удаляя ни одну.

### 2026-12-02: package 85 — bounded single-layer 4K, live declaration expiration and smaller landscape tablets
CI #1963 SUCCESS on package 84. Windowed 4K accepts up to 1s at 24–30 FPS, one active layer only; replacement reserve is not required on this path, a single 3840×2160 RGBA frame fits the existing 48MiB frame-cache cap (canvas and decoder memory separate). Explicit source pixel limits follow requested resolution; 32MiB actual output cap, bitrate preflight, codec, color, cancellation and watchdog unchanged. Declaration timestamp state expires while Settings stays mounted, malformed stored rows are isolated and practical proofs unchanged. Shared display adapter computes landscape recording rail from visible width, clears it on compact/untrusted fold layouts, no change to camera ownership. Existing editor mounts gain a narrow tools rail on 800–959px landscape tablet windows, full-width timeline; measured fold pane remains single column. Three new tests and extended DOM test, local NOT RUN, CI pending. Formal C/F/T unchanged; Astra paused.

### 2026-12-02: package 86 — dual-layer 2K, high-rate Full HD and accessible modal isolation
CI #1964 SUCCESS on package 85. Window renderer permits two active layers in 2K up to 3s at 24–30 FPS and Full HD up to 3s at 48–60 FPS, retaining replacement-frame reserve, source/output size and memory limits, color restrictions and exact codec checks. 4K stays single layer. Native candidate selection intersects conflicting same-size sensor timing, rejects invalid explicit bounds, tolerates malformed OEM arrays, and defaults only to an unambiguous public ID. Previously selected disappeared ID stays explicit. Encoder query generation isolates malformed output rows. Accessible modal controller masks background sibling branches with reversible aria-hidden/inert, updates on direct ancestor child-list changes, restores previous attributes across nested dialogs and cleanup; no camera ownership change. Four new tests plus extended export tests. Local NOT RUN, CI pending; formal C/F/T unchanged; Astra paused.

### 2026-12-02: package 87 — scoped high-rate validation, dynamic modal focus, exact camera declarations
CI #1965 failed two unit tests (1383/1385 passed); later checks skipped. The shared encoder/output validator now accepts Full HD 48–60 FPS only when explicitly called by the bounded windowed planner, keeping the continuous path unchanged. Forward-only Full HD high-rate export routes to that plan, with 3s limit and existing frame/file/source budgets. The dialog test explicitly focuses its opener after DOM relocation (relocation blurs it); real assertion remains. Modal subtree changes restore focus when its focused control disappears. Physical member IDs must be uniquely enumerated before being marked independently available. Malformed exact encoder responses cannot replace prior candidates or count as completed; valid empty responses retain their semantics. Five new tests, local NOT RUN, CI pending; confirmed baseline #1964, Astra paused.

### 2026-12-02: package 88 — single decoder lease and shared export clock
CI #1966 SUCCESS on package 87. Owner prioritizes bugs/optimization. Window renderer retains one paused decoder and object URL across adjacent windows of the same source, releases on source change and cleanup, revalidates every trim, and schedules audio against the same captured clock anchor as video. Bounded 24–30 FPS durations expand to 48/24/12/6/3s (360p through 4K), high-rate SD/HD/FHD to 24/12/6s, existing 48MiB frame cache, 32MiB output, 180s deadline, PCM/color constraints and single-layer 4K remain. Three new tests plus updated boundaries; local NOT RUN, CI pending. Remaining functional limitations prevent claiming 100% for direction 3; others unchanged, Astra paused.

### 2026-12-02: package 89 — bounded tiled manual color and trimmed audio ownership
CI #1967 SUCCESS on package 88. Windowed rendering uses existing color transform at full output/cropped resolution up to a 2560×1440 scratch, reads/writes stripes at most 262144 pixels (1 MiB per ImageData), retains CPU pixel-rate limits and continuous path restrictions. Supports two colored 2K layers at 30 FPS and single FHD at 60 FPS within budget; suitable forward-only projects route to bounded window planner. No 4K manual color claim. Audio preparation groups by media ID, shares exact reverse trim buffers, drops full source references for reverse-only groups and retains original output order. Existing 24 MiB logical PCM budget and original-source decoding gates stay. Three new tests, local NOT RUN, CI pending. Direction 3 remains 99.95% until remaining approved functionality is closed; Astra/main unchanged.

### 2026-12-02: package 90 — direct single-frame 4K composition, 4K color and compact mixed audio trims
CI #1968 SUCCESS on package 89. 4K windows hold exactly one output frame; lower layer stays on the output canvas during the sequential decoder switch, upper layer is painted over it, and only the finished composition is read back. Normal 4K overlaps route to the same bounded window renderer. Existing two-layer validation, 48 MiB frame cache, 32 MiB output cap, 180s deadline and 3s 4K limit remain. Tiled color supports one corrected 4K layer at 24–30 FPS, up to 262144 pixels per tile, separate 4K scratch released before final frame readback; two corrected 4K layers remain unsupported. Forward and mixed audio groups may compact unique direction/range copies if total copy size is at most half the source and peak PCM stays within 24 MiB, preserving sample offsets, source bytes and output order. Whole-source decode gates remain. Three new tests and extended existing tests. Local NOT RUN, CI pending; direction 3 not yet complete; Astra/main unchanged.

### 2026-12-02: package 91 — two corrected 4K layers and bounded long PCM16 WAV trim reads
CI #1969 SUCCESS at save. Sequential one-frame 4K composition permits two corrected layers at 24–30 FPS, one scratch at a time. Windowed plan caps expand to 120/60/30/15/6s at 24–30 FPS and 60/30/15s SD/HD/FHD at 48–60 FPS; exact output/file/48MiB frame caps remain, overall watchdog 180–600s with unchanged per-step timeouts. Long PCM16 little-endian WAV with mono/stereo and 44.1/48kHz can read only selected sample ranges when full-source decoding exceeds budget. RIFF/header/duration validation, actual temporary byte + PCM accounting under 24MiB, direction-specific exact range sharing and unchanged original files. Other formats retain full decode restrictions; pitch preservation not implemented. Two new tests plus updated boundaries. Local NOT RUN, new CI pending. Direction 3 incomplete; Astra/main unchanged.

### 2026-12-02: package 92 — bounded pitch-preserving tempo and chunked PCM WAV input
CI #1970 SUCCESS on package 91. Prepared PCM uses a bounded WSOLA overlap-add algorithm for 0.25–4× tempo; same source-rate grains and joint stereo correlation, exact planned duration, direction baked into output and normal-rate scheduling. Quality is approximate for complex/transient-heavy audio, not claimed perceptually identical. Forward/reverse separate audio previews enable browser pitch preservation. Unique PCM references and peak allocations are accounted under existing 24MiB budget; guarded yields check cancellation. Long PCM16 WAV reads at most 256KiB compressed/raw input at a time and writes directly into the selected output buffer, including reverse sample positions across chunks. Four new tests; local NOT RUN, CI pending. Long compressed sources and remaining 2K/4K workload constraints still open; direction 3 not yet 100%; Astra/main unchanged.

### 2026-12-02: package 93 — bounded integer WAV, shared tempo results, resilient native rows and adaptive recovery
CI #1971 SUCCESS on package 92. The bounded range reader accepts standard little-endian integer PCM 8/16/24/32-bit mono/stereo at 8–192 kHz with exact block/byte-rate and file bounds; unchanged 24 MiB PCM budget and 256 KiB input chunks. Identical WSOLA work on the same original buffer/offset/duration/speed shares one result; timeline placement remains independent and source references are released as before. Malformed native encoder/camera rows and saved diagnostic codec arrays cannot block valid remaining rows or imply proof. Fold/tablet scroll recovery queues the last stable user anchor before pagehide even during a pending restore; a landscape tablet with less than 600 visible CSS pixels returns to compact layout without altering fold precedence. Six new tests, local NOT RUN, CI pending. C/F/T formal indices unchanged; no 100% claim; Astra/main unchanged.

### 2026-12-02: package 94 — bounded 2K high-rate output, fair lens queues and stable fold geometry
CI #1972 SUCCESS on package 93. Windowed 2K accepts 48–60 FPS up to 10s, 24–30 FPS up to 20s, 4K 24–30 FPS up to 10s. Exact codec, source bounds, frame/file caps and deadlines remain; continuous renderer unchanged. One corrected 2K layer at 60 FPS is within existing color pixel-rate budget. Round-robin unique declaration and practical encoder candidates prevent the first lens exhausting the global cap. Canonical valid fold pane ordering deduplicates geometry evidence and native surface refreshes without changing actual pane bounds. The existing display adapter test covers an obscured small landscape tablet and recovery. Five new tests and extended existing tests, local NOT RUN, new CI pending. Formal indices unchanged; Astra/main unchanged.

### 2026-12-02: package 95 — continuous long compressed soundtrack and fair practical mode selection
CI #1973 SUCCESS on package 94. A single forward compressed audio clip covering the complete continuous timeline may use a real HTMLAudioElement connected to the existing export AudioContext destination instead of whole-file PCM if its decode budget is exceeded. Exact duration, trim, rate/pitch, seek on video cuts, clock drift and cleanup are guarded; unsupported playback aborts. Existing bounded PCM/reverse/windowed path stays unchanged. Practical recording modes round-robin within each evidence rank, silent diagnostic media/full MP4 coverage rejects microphone-enabled rows, and empty disjoint visible bounds remain within the shell. Four new tests, local NOT RUN, new CI pending. Formal indices unchanged; no 100% claim; Astra/main unchanged.

### 2026-12-02: package 96 — mixed streaming soundtrack and extended bounded PCM WAV
CI #1974 SUCCESS on package 95. Continuous rendering supports a single full forward compressed soundtrack together with short PCM clips; the existing real media-element mixer and clock checks remain, with no repeated source load for the candidate. Bounded WAV parsing/trim now accepts IEEE float32/64 and exact PCM/float extensible subtypes, full-width valid bits and mono/stereo masks; nonfinite/overflow samples rejected, original unchanged, existing 24 MiB/256 KiB budgets and reverse read maintained. Oversized physical IDs excluded; contradictory finalized audio evidence invalidates capture identity; zero aspect ratio is rejected on recreation; zoom-out tablet uses compact controls and recovers at normal scale. Six tests, local NOT RUN, CI pending. Formal indices unchanged; Astra/main unchanged.

### 2026-12-03: package 97 — continuous two-layer 2K and fresh display/diagnostic state
CI #1975 failed 1/1426 because old integer WAV test rejected IEEE float32 after package 96 added it; the test now requires acceptance of valid float32 while rejecting unsupported float8/24 and A-law. CI #1974 remains last confirmed. Continuous 2K output supports up to 45s two-layer composition of Full HD inputs at 24–30 FPS, retains 96 MiB byte cap and actual canvas sizes, 4K unchanged. Recorder pause/resume events are acknowledged with bounded cancellation before proceeding. Current camera IDs precede stale retained rows; attempted lens count influences recalculated diagnostic order; declared small safe sizes are selectable. Native overlay rejects stale larger VisualViewport; portrait/square tablet compact fallback below 600 visible px. Six targeted tests plus corrected prior test, local NOT RUN, CI pending. Formal indices unchanged; Astra/main unchanged.

### 2026-12-03: package 98 — multiple streaming soundtracks and consistent visible geometry
CI #1976 1432/1432 tests PASS, TypeScript TS4111/TS2379 failed in a new test fixture, APK/AAB skipped. Correct typed index access and typed complete camera rows. Up to three complete forward compressed soundtracks use independent HTMLAudioElements, source cache by ID, independent trim/rate/clock validation and cleanup, same mixer and existing three simultaneous audio clip and 24 MiB PCM limits. No long compressed reverse/windowed claim. Extensible WAV cbSize cannot exceed fmt bounds. Explicit conflicting microphone flags invalidate evidence; missing legacy flag does not contradict a confirmed row. Ordinary camera candidates and selection use same 80–8192 dimension bounds. Fold fallback uses real visible content width/origin; tablet camera rail withheld below 600px. Five targeted tests, expanded WAV regression, corrected fixture; local NOT RUN, new CI pending. Formal indices unchanged; Astra/main unchanged.

### 2026-12-03: package 99 — cut-aligned streaming audio and bounded windowed WAV
CI #1977 SUCCESS on package 98, including APK/AAB artifacts; public release skipped. Continuous streaming candidates may span exact existing video cuts, with inactive tracks paused, per-interval seek/clock checks, maximum three streaming elements. Windowed renderer classifies long unscaled PCM WAV and reads each intersecting source range while recorder is paused, including descending reverse source windows; persistent and current block PCM jointly bounded at 24 MiB. Speed-changed and unsupported compressed reverse audio retain previous path and limits. High-speed aliases rejected; conflicting explicit finalized inspection fields invalidate evidence; native preview clips subpixel visible viewport boundaries for fold/tablet. Five targeted tests, local NOT RUN, new CI pending. Formal indices unchanged; Astra/main unchanged.

### 2026-12-03: package 100 — internal audio boundaries and current camera/viewport geometry
CI #1978 failed to import five suites due to doubled regex escapes in WAV MIME parsing; 1368 executed tests passed, TypeScript/APK/AAB skipped. Exact MIME list fixes parse failure. Continuous rendering splits internal video intervals at eligible long forward compressed audio trim boundaries, preserving original source indices, both layer trims, speed, transitions, effects, project and original files; at most 37 internal intervals, minimum .25s, up to three streaming elements, otherwise PCM fallback. Diagnostic queue filters currently available public IDs before cap; physical members outside bounded public list not marked independently selectable. Tablet rails suppressed on stale out-of-window VisualViewport offsets/dimensions during fold/rotation. Three new targeted tests and expanded diagnostic regression, local NOT RUN, CI pending. Formal indices unchanged, Astra/main unchanged.

### 2026-12-03: package 101 — continuous bounded WAV blocks and durable evidence
CI #1979 SUCCESS on package 100, APK/AAB and artifacts confirmed, public release skipped. Continuous video rendering reuses the range WAV reader for long forward/reverse unscaled WAV, divides internal intersecting intervals into <=4s blocks (max 80), preserves source index mapping, layers, transitions and project. Block PCM plus persistent PCM remains within 24 MiB; prepare before playback/resume, release on cut/abort. Long compressed reverse and long speed-changed WAV remain limited. A later unsupported success claim cannot replace actual decoded mode evidence; diagnostic evidence lookup filters incomplete stale camera rows before its cap. Common fold/tablet visible geometry now uses actual intersection, including zero-area stale viewports. Three targeted tests and expanded adapter DOM regression, local NOT RUN, CI pending. Formal indices unchanged, Astra/main unchanged.

### 2026-12-03: package 102 — bounded long WAV tempo and consistent camera catalog
CI #1980 SUCCESS on package 101, APK/AAB artifacts confirmed, public release skipped. Both range WAV renderers map block timeline to speed-adjusted source trim (including descending reverse windows), stretch selected PCM in <=1s output chunks using existing WSOLA, schedule at 1x; retained and transient PCM bounded by 24 MiB. Block-level approximate pitch preservation, no sample-perfect cross-block claim. Continuous block planning uses speed-adjusted duration. Long compressed reverse remains limited. Camera capture revalidates bounded unique public IDs, diagnostic denominator filters stale incomplete rows before cap. Tablet editor side tools use measured visible height with existing viewport fallback; separating folds unaffected. Five targeted tests plus expanded WAV regression, local NOT RUN, CI pending. Formal indices unchanged; main/Astra unchanged.

### 2026-12-03: package 103 — Android private compressed-audio PCM spool
CI #1981 SUCCESS on package 102. EditorAudioDecodePlugin stages compressed audio-only input in private cache, uses real MediaExtractor/MediaCodec PCM16 decode to disk, checks contiguous timestamps, format, duration and byte counts, bounds input 32 MiB, PCM 96 MiB, source 600s and three sessions, 256 KiB transfers, worker serialization, resource safety and token/lifecycle cancellation. Both renderers reuse range PCM readers with the existing 24 MiB heap budget and reverse/tempo mapping. Browser retains old limits, no device or gapless accuracy guarantee. Physical member filtering before cap, bounded diagnostic queue reduction and invalid tablet offset fallback. Five targeted tests, mock bridge actual bytes not native runtime validation; local NOT RUN, CI pending. Main/Astra and formal indices unchanged.

### 2026-12-03: package 104 — production logical lens selection and measured editor monitor
CI #1982 SUCCESS on package 103, Android APK/AAB artifacts confirmed. NativeLensSelect is used directly by NativeRecordingPanel; unique bounded public IDs only, explicit unavailable selection retained, logical group label, no fabricated standalone physical ID. Current profile and summary align with catalog; per-lens preferences accept supported small modes and full bounded IDs. Tablet monitor and tool caps published by existing display adapter, cleaned in compact/fold/dispose; old WebView aspect-ratio fallback spacer. Native PCM lease rejects concurrent source uploads. Four new targeted tests and expanded DOM rotation scenario; local NOT RUN, CI pending. C-03 preliminary 0.5→1 for executable production selector logic, not OEM proof; all other scores unchanged. Main/Astra unchanged.

### 2026-12-03: package 105 — restore measured monitor and unify recording mode catalog
CI #1983 failed six display tests because tabletEditorMonitorWidth was absent; 1450 passed and remaining build stages skipped. Last green #1982. Restore production geometry function with direct tests, retain all integration assertions. Native recording UI and capture revalidation use the same bounded, deduplicated usable normal size/FPS catalog; small valid sizes survive recreation, stale modes are shown unavailable without implicit FPS substitution, controls disabled while refreshing. Disabled selector ignores change; audit uses indexed current profile lookup. Two new tests plus extended selector scenario, local NOT RUN, CI pending. C-03 remains preliminary, other formal indices unchanged, main/Astra unchanged.

### 2026-12-03: package 106 — atomic per-lens capture settings
CI #1984 unit 1458/1458 PASS, strict TypeScript failed readonly physical metadata, subsequent stages skipped. Correct the function contract to CameraCatalogEntry. NativeCaptureSettings used directly by NativeRecordingPanel; controlled snapshot changes, per-lens persisted compatible modes, stale/disconnected mode and discovery gating, exact start guard. Direct two-lens React DOM interaction and readonly catalog regression. No native hardware claim. C-02/C-03 preliminary pending full CI, other indices unchanged; main/Astra unchanged.

### 2026-12-03: package 107 — measured vertical fold camera panes
CI #1985 unit 1460/1460 PASS, strict TS failed stale sizes identifier; APK/AAB skipped. Remove duplicated stale render check, retain fresh exact selection guard before start. Vertical fold adapter uses clipped camera intersections and chooses tri, adjacent side pair or single measured pane; explicit width/start prevent spanning an unused third hinge, shell-relative navigation, cleanup on ordinary/untrusted/dispose. Two direct geometry regressions. Local NOT RUN, CI pending. No OEM or full UI validation claim, formal scores unchanged, C-02/C-03 preliminary. Main/Astra unchanged.

### 2026-12-03: package 108 — horizontal fold intersections and legacy-compatible editor frame
CI #1986 SUCCESS, all required build stages and Android artifacts passed, public release skipped. Confirm C-02/C-03. Horizontal fold layout chooses measured upper/lower camera intersections or one remaining usable pane; exact geometry applied and cleaned. Existing display adapter publishes measured Settings columns. EditorPro uses EditorMonitorFrame/Canvas with flow spacer, 16:9 and project letterboxing independent of CSS aspect-ratio support; same video children remain mounted. Two direct tests, expanded visual viewport scenario; local NOT RUN, new CI pending. T-09 preliminary, other indices unchanged. Main/Astra unchanged.

### 2026-12-03: package 109 — safe mixed-fold fallback and exact diagnostic catalog
CI #1987 SUCCESS for package 108; T-09 confirmed. Mixed or undersized four-pane camera layout falls back to one real clipped pane using the existing single-pane CSS, not a full view spanning the hinge. Four-pane row roles are sorted horizontally after grouping, overlapping horizontal panes rejected. Practical diagnostic recording queue shares the bounded normal size catalog with production capture, and conflicting explicit measurements of FPS, timeline completion or audio evidence for one finalized capture ID invalidate its credit. Negative visual viewport dimensions/scale use compact controls, transient zero behavior retained. Five targeted tests, local NOT RUN, new CI PENDING. No new formal credit or OEM claim; main/Astra unchanged.

### 2026-12-03: package 110 — bounded camera catalog, exact export identity and measured navigation
CI #1988 unit 1469/1469 PASS, strict TS failed optional output-size array in test; APK/AAB skipped. Correct test fixture without weakening assertions. Normal resolution discovery stops after 60 accepted unique sizes. Export observation storage rejects contradictory file identity for the same explicit outputClipId across interleaved renders, while retaining independent files and updates to sampling/download receipts. Quad/tabletop navigation uses shell-relative control-pane coordinates; tablet navigation is centered within measured visible width and variables cleared with existing lifecycle. Four targeted tests, local NOT RUN, new CI PENDING. No new formal credit; main/Astra unchanged.

### 2026-12-03: package 111 — one practical AVC plan and visible Settings workspace
CI #1989 SUCCESS for package 110. Shared plannedNormalAuditModes drives both the historical plan denominator and practical recording queue with bounded, deduplicated camera-specific AVC declarations and normal FPS/size rules; small and portrait modes no longer disappear from coverage. Current live catalog remains an additional queue gate. No recording proof from declarations. Existing display adapter publishes measured Settings width (max 1120px), left offset and shared columns for both Settings groups and advanced actions; errors span all columns, compact/fold/dispose remove variables. Three new targeted tests and expanded DOM adapter regression, local NOT RUN, CI PENDING. No formal score increase, main/Astra unchanged.

### 2026-12-03: package 112 — visible camera fold panes and actionable diagnostic evidence
CI #1990 SUCCESS for package 111. Fold adapter intersects the camera DOM rectangle with VisualViewport before selecting real panels; side/tri preview, HUD, settings and dock use the measured vertical extent. Direct DOM adapter test exercises native simulated tri/side/single/tabletop/flat transitions without remounting camera; no native hardware or browser pixel-level claim. F-09/F-10/F-14 preliminary pending CI and review of complete software coverage. Shared normal diagnostic plan bounds contributing lenses after eligibility and exact historical matching for queue/coverage uses that plan, preserving independent broad historical observation behavior. Tablet nav test expanded. Two targeted tests, local NOT RUN, new CI PENDING; main/Astra unchanged.

### 2026-12-03: package 113 — background capture cancellation and exact decoded dimensions
CI #1991 SUCCESS for package 112; F-09/F-10/F-14 confirmed on direct production adapter, not hardware. CameraTab synchronously cancels pending WebView recording intent on background/pagehide, stops active encoders without resetting saving, aborts delayed/interval photography, gates hidden starts and late start callbacks. Orientation uses existing foreground preview recovery, not recorder commands. Diagnostic editor accepts exact coded/display-swapped dimensions only. Slightly staggered vertical panes share the true common vertical extent. Three targeted tests, local NOT RUN, new CI PENDING; no new formal credit, main/Astra unchanged.


### 2026-12-03: approved development acceleration policy
See the current 80/20 release-oriented development architecture at the start of this file and AGENTS2.md. Existing runtime contracts and history unchanged; no implementation or build in this documentation-only package.

### 2026-12-03: package 114 — dual start authorization at encoder boundary
CI #1992 failed one outdated interval-photo assertion (1480/1481); update it to require both mounted and visible checks, not weaken coverage. CameraTab's common photo entry checks visibility and mount, background event synchronously records stop/cancel intent, stopping without an active encoder is not a new cancellation. Dual recorder checks current owner/visibility/generation at the actual second onstart before declaring both started; revocation stops both synchronously and salvages actual data without claiming a clean pair. Two executable dual lifecycle scenarios; local NOT RUN, single CI PENDING. No new formal credit; main/Astra unchanged.

### 2026-12-03: package 115 — bounded late track recovery and partial-chain resume
CI #1993 SUCCESS. ForegroundReturnEpoch allows one actual delayed track loss within 2.5 seconds of rotation/foreground return, with no healthy-stream restart, no second reopen after recovery and no switch during recorder finalization. CameraTab rejects hidden preview acquisition/retry, releases a late stream and rejects ended from an obsolete source; existing exact owner guard retained. Full decode candidate order prioritizes a retained half-confirmed chain, then untouched pairs, then completed pairs (retained for coverage), preserving exact identity and latest-output proof. Three targeted tests; local NOT RUN, CI PENDING; no formal increase; main/Astra unchanged.

### 2026-12-03: package 116 — native foreground promotion during journal recovery
CI #1994 SUCCESS. Explicit Camera2 start/preview is promoted immediately with a truthful recovery notification before slow worker journal recovery finishes. MAIN owns one deferred command and completion, STOP revokes it before camera open, foreground denial does not replace the previous file. Plugin STOP recognizes an active service during recovery; isRunning reflects recovery. WebView checks active native service ownership even with idle/saved state before/after media acquisition. Existing Java source contract updated, one direct acquisition test added; no native-device claim, local NOT RUN, CI PENDING. No formal score increase. Main/Astra unchanged.

### 2026-12-03: package 117 — executable native recovery gate and durable journal failure
CI #1995 SUCCESS. The actual Android service uses a MAIN-only generic CaptureRecoveryGate to retain at most one explicit command and replay exactly once, cancel on STOP, destroyed service or unsuccessful recovery, and never reopen a cancelled instance. appendChecked exposes durable audit commit success without breaking existing append callers; recovery fails closed if interrupted audit/status commits fail. Existing MP4 files remain untouched. Host JDK exercises the actual pure Java gate in the existing Vitest suite (five lifecycle scenarios), in addition to the preserved source wiring checks. Local NOT RUN, CI PENDING. C-40 candidate 0.5→1.0 pending confirmation, no hardware claim. Main/Astra unchanged.

### 2026-12-03: package 118 — shared browser capture lifecycle and CI recovery
CI #1996 failed only the JVM test suite setup (window undefined in explicit node environment); 1487 executed tests passed. Run that same host Java subprocess in existing jsdom, preserving all five scenarios. CameraTab uses production bindCameraLifecycleEvents for foreground/rotation/lock/pagehide, revokes current capture intent through the same interruption path on real current video loss, rejects obsolete source, publishes latest single/dual phase synchronously before React render. Executable DOM event subscription scenario plus existing guards; local NOT RUN, CI PENDING. No physical continuity claim. Main/Astra unchanged.

### 2026-12-03: package 119 — shell-relative tablet workspaces
CI #1997 SUCCESS; C-14/C-39/C-40 confirmed executable coverage, C 43/43 (index only). The existing display adapter measures the shell when tablet-sized, intersects it with visible viewport, publishes shell-relative Settings/navigation geometry and bounds camera rail/editor monitor to that intersection. Active tab selects its workspace and clears inherited vertical offset before measuring a replacement. DOM adapter test traverses portrait/wide/shifted/fold/flat; local NOT RUN and new CI PENDING. No hardware claim or F/T credit until confirmation.

### 2026-12-03: package 120 — measured vertical pane navigation
CI #1998 SUCCESS. The existing display adapter positions editor/Settings navigation in the selected real pane's shell/visible intersection on both axes, reserves only extra overlap with content and clears measured variables when leaving fold or disposing. Full-screen overlays preserve their independent workspace geometry. Tablet/fold navigation wraps labels, retains 44px touch height where room exists, exposes aria-current, and marks icons decorative. Production DOM transition upper/lower/keyboard/flat pending CI, local NOT RUN. Tablet index T-11/T-12/T-13 confirmed by #1998; no OEM claim.

### 2026-12-03: package 121 — measured camera-local tablet rail
CI #1999 SUCCESS. Existing observer measures actual camera rectangle in tablet windows and intersects it with visible viewport. Landscape publishes distinct preview/HUD and controls/settings rectangles; narrow/short camera geometry uses compact layout, fold geometry retains priority, measured tablet CSS clears on reset/disposal. Camera settings region labelled with aria-controls and adaptive 44px/wrapping controls. Direct DOM adapter test retains open settings, video node and field value across shifted landscape/fold/compact/landscape; local NOT RUN, CI PENDING. No new confirmed score or device claim.

### 2026-12-03: package 122 — timeline anchor across reflow and uniform camera crop
CI #2000 SUCCESS; F-06/T-08 confirmed measured adapter coverage. EditorPro distinguishes automatic endpoint clamping during geometry/zoom changes before resize measurement from deliberate scrolling, retains intended content-time through invalid transient geometry, and records explicit clip reveal. Camera focus maps through a uniform proportional cover crop and rejects invalid arithmetic, without changing the existing CSS fit or intentional anamorphic modes. Two targeted tests; local NOT RUN, new CI PENDING. F-07/T-07 candidates only; no device claim.

### 2026-12-03: package 123 — strict tuple typing for proportional preview regression
CI #2001 on package 122: all 1494 tests and 252 test files passed; required strict TypeScript failed with eight diagnostics in camera-controller.test.ts because dimension pairs inferred as arrays under noUncheckedIndexedAccess. Retain exact three dimension cases and all assertions, use readonly tuple literals (`as const`) so width and height are defined. No runtime contract, TypeScript configuration or workflow change. Local NOT RUN, single corrective CI PENDING; F-07/T-07 remain candidates until confirmed. Main/Astra unchanged.
