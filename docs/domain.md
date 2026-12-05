# Domain

This file is the primary location for verified domain terms, domain rules, invariants, value ranges, and state transitions; code alone is not sufficient evidence for a domain rule.

## Sleep recovery invariants

- Adult sleep remains in the range 0–100. A complete sleep consists of two 15-second phases (30 seconds total). Indoor house and tavern sleep restore up to 100; nature and ground sleep restore only up to 80. While actually sleeping outdoors, a preexisting value above 80 decays at the normal resting rate (one point per 16 simulated seconds) until 80, without immediate truncation. The fractional decay accumulator survives outdoor sleep completion while above 80.

## Social need invariants

- Adult social need ranges from 0 to 100; children do not consume social need.
- At rest social need loses 1 point per 20 simulated seconds; during actual work it loses 1 per 10 seconds. A job assignment alone is not active work.
- One shared conversation has exactly two adults and **distinct adjacent reachable meeting cells**, one for each person. Its minimum duration is **7.5 simulated seconds**; a full conversation lasts **15 seconds**. Each participant recovers up to 12 points continuously per full conversation, capped at 80. A value above 80 decays at the idle rate until 80, never by immediate truncation. At 80 the conversation maintains the value. Reaching the recovery ceiling never ends a conversation before its minimum duration. A resident whose conversation interrupted a real work opportunity (captured at start) can naturally end the paired conversation at social value 80 or higher after the halfway point, without a penalty; that half conversation does not count as a fully completed talk. Two idle residents can continue their conversation indefinitely in full 15-second cycles (without gaps or extra points at or above 80) until another duty or urgent need intervenes.
- An idle person's autonomous social invitation may involve only another idle person. Neither person may be simultaneously involved in another conversation.
- At social need 0 normal work is refused. The refusal remains active until need reaches at least 40; critical hunger and sleep can interrupt social activity.
- A participant who is avoidably removed during the first unfinished conversation of a continuous social phase loses 5 points; points already received are not rolled back. Once that participant completes one conversation in the same phase, later conversation interruptions in that phase have no penalty. Involuntary loss of a partner and critical hunger/sleep are exempt. The other participant is never penalized for somebody else's removal.
- The complete paired task and per-person phase progress are authoritative save state; a player command can end the activity immediately.
- A completed tavern supports six reserved visitors, including at most two bed reservations, counted once per resident across food, social and sleep tasks. House sleep has preference; tavern sleep restores 30 points per 15-second phase, capped at 100. Tavern conversations have double normal recovery with the same ceiling of 80. The abstract test resource is reserved at a social value of 80 or less, consumed once after ten simulated seconds, and grants 24 points capped at 100. An interruption releases the reservation. While above 80, normal resting social decay applies. Gardens, festivals, their delayed effects and religion are not part of the current implemented rules.

## Strukturkategorien

- **Verwaltbare Gebäude** sind normale Gebäudeinstanzen, die in der Gebäudeübersicht erscheinen und gebäudebezogene Verwaltungs- oder Hinweisfunktionen besitzen können.
- **Infrastruktur** sind baubare statische Elemente, die Baukosten, Bauzeit, Bauarbeiter und Abriss mit Gebäuden teilen können, aber nicht als normale Gebäude verwaltet oder gezählt werden.
- Palisaden sind Infrastruktur.
- Ackerflächen bleiben eine eigene, gebäudeintern gespeicherte Domänenkategorie und sind weder verwaltbare Gebäude noch Infrastruktur.
- Künftige Tore und vergleichbare konstruierbare Elemente sollen die Infrastrukturkategorie erweitern. Wege gehören nur dann dazu, wenn sie als eigenständige konstruierbare Elemente statt als Terrain modelliert werden.

## Palisaden

- Ein Palisadensegment belegt genau eine Mikrokachel und kostet 1 Holz.
- Ein Linienauftrag umfasst höchstens 50 Routenzellen. Bereits vorhandene Palisaden auf dieser Route zählen gegen dieses Limit. Wird das Ziel wegen des Limits oder wegen der Wegweiser-Abdeckung nicht erreicht, bleibt der gefundene Teilabschnitt gültig und baubar.
- Bereits vorhandene Palisaden blockieren ausschließlich die normale Bewohnerbewegung, nicht die Palisaden-Planungs-A*. Sie dürfen als Startpunkt, Zielpunkt oder Zwischenzelle eines neuen Linienauftrags verwendet werden.
- Auf einer bereits vorhandenen Palisadenzelle wird kein zweites Segment angelegt und kein Holz berechnet; Kosten und Baustellen entstehen nur für neue Segmente.
- Jede Palisadenzelle muss innerhalb des Orientierungradius mindestens eines platzierten Wegweisers liegen; wie bei Gebäudeplatzierung ist dafür keine Verbindung dieses Wegweisers zum übrigen Netz erforderlich.
- Der Palisaden-Baumodus zeigt die aktuell gültige Wegweiser-Bauregion bereits vor der Startwahl und weiterhin während der Zielwahl.
- Ein unfertiges Segment bleibt begehbar. Ein fertiges Segment blockiert Bewegung.
- Pro Palisadensegment darf höchstens ein Bauarbeiter zugewiesen sein.
- Nach vollständiger Materialanlieferung benötigt ein Palisadensegment genau eine Simulationssekunde Bauarbeit.
- Bauarbeiter und Materiallieferung bedienen Palisaden von einer erreichbaren Nachbarzelle; die Seite ist nicht festgelegt und kann je nach Erreichbarkeit wechseln.
- Die blaue Flagge an einer unfertigen Palisade ist eine abgeleitete Anzeige einer bestehenden Bauarbeiter-Zuweisung und kein eigener Simulationszustand.


## Schule und Ausbildung

- Eine Schule kostet 4 Holz, 2 Backsteine, 2 Steinblöcke und 2 Dachziegel.
- Ein Unterricht verbindet genau einen Lehrer und einen Schüler mit genau einer fertigen Schule und einem Zielberuf.
- Ein Lehrer darf höchstens an einem aktiven Unterricht beteiligt sein.
- Unterricht beginnt nur bei Anwesenheit beider Beteiligten an der Schule und benötigt 60 simulierte Sekunden Anwesenheitszeit.
- Essen oder Schlafen unterbricht den Unterricht ohne Verlust des bisherigen Unterrichtsfortschritts.
- Während aktivem Unterricht gelten Hunger- und Schlafverbrauch wie bei normaler Arbeit.
- Erfolgreiche Ausbildung verleiht dem Schüler dauerhaft die Berechtigung zum Zielberuf, auch nach späteren Berufswechseln, aber keine praktische Erfahrung in diesem Beruf.
- Nach erfolgreichem Unterricht wird der Lehrer nach Möglichkeit zu seinem vorherigen Arbeitsplatz zurückgeführt.


## Viehzüchterei und Zucht

- Eine neue Zucht reserviert genau zwei ausgewachsene, zuchtfähige Tiere derselben Art.
- Der Viehzüchter holt beide Elterntiere nacheinander physisch ab; ein abgeholtes Tier folgt dem Viehzüchter bis zur Viehzüchterei.
- Die eigentliche Zuchtzeit beginnt erst, wenn beide reservierten Elterntiere die Viehzüchterei erreicht haben.
- Eine Zucht verbraucht 4 Weizen und 4 Wasser.
- Die eigentliche Zucht dauert 10 simulierte Sekunden.
- Nach Abschluss verlassen die beiden Elterntiere und das Jungtier das Gebäude wieder in Richtung der umliegenden Weide.

## Fischschwärme

- Jede zusammenhängende Wasserregion besitzt genau einen Fischschwarm.
- Ein Fischschwarm hat eine maximale Kapazität von 15 Fischen.
- Ein erfolgreicher Angelversuch reduziert den Bestand des zugehörigen Schwarms um genau 1.
- Ein Schwarm mit Bestand 0 bleibt bestehen und kann sich wieder erholen; er liefert bis dahin keinen erfolgreichen Fang.
- Solange der Bestand unter der Kapazität liegt, wächst er alle 60 simulierten Sekunden um genau 1 Fisch.
- Die visuelle Position eines Schwarms innerhalb seiner Region beeinflusst die Angelbarkeit nicht.
- Bei Beständen von 3, 2 oder 1 werden exakt 3, 2 oder 1 sichtbare Fische dargestellt; bei 0 keiner.

## Building progression invariants

- A building unlocks only after all of its current unlock prerequisites have been satisfied. Prerequisites may come from the required production chain and from resident qualification or profession experience.
- Building unlocks are permanent progression. Once a building has been unlocked, later loss of a prerequisite production building or qualified resident never revokes that unlock.
- If a building type has multiple construction or upgrade levels, each level is unlocked separately.
- Each level evaluates its own prerequisites. Unlocking one level never implicitly unlocks later levels unless their prerequisites are also satisfied.

## Housing invariants

- A completed residential building has a level from 1 through 5 and therefore 2 through 6 apartments.
- One apartment can be occupied by at most one household.
- One household occupies exactly one apartment in exactly one residential building.
- One person belongs to at most one household.
- Household membership, not a direct building reference on the person, is the authoritative source for a person's home.
- Household size does not consume additional apartments. Children remain members of their parents' household without extra housing capacity.
- Assigning a home to an already housed person moves the existing household as a unit.
- A residential upgrade does not grant its additional apartment until the upgrade construction is complete.
- Direct construction of residential level N costs the sum of level costs 1 through N; an upgrade costs only the target level's increment.
- Residential level 1 requires a completed farm. Higher levels additionally require the production buildings for every processed construction material in their cumulative direct-build cost.
- Residential level unlocks are permanent world progression. Removing a prerequisite production building never revokes an already unlocked residential level.
- An unhoused person is a valid simulation state.
- When the later age system makes a child an adult, that person leaves the parental household and is not assigned a new apartment automatically.

## Family invariants

- Sex does not change profession, work, need or equipment rules.
- A marriage relation is symmetric: if A has spouse B, B has spouse A.
- A person can have at most one spouse.
- Children and parents cannot marry each other; siblings sharing a parent cannot marry each other.
- Partner candidates are reserved while an active searcher travels to them.
- Marriage never creates an apartment. It only merges existing household state when housing exists.
- Married adults with one existing household share it; two existing households collapse to one randomly retained apartment.
- Only married opposite-sex adults in the same household are eligible for the current biological birth system.
- One birth creates 1/2/3 children at 90/9/1 percent probabilities.
- Children remain in the parents' household without consuming another apartment.
- Children have no hunger, sleep, profession, work assignment or player movement commands.
- Childhood lasts five simulated minutes; the visual stage switches from baby to child halfway through.
- Adult transition removes the child from the parental household and never assigns a replacement apartment automatically.
- Birth policy is always one of low/medium/high; there is deliberately no disabled option.
- Active family tasks yield to hunger and sleep. The family task remains authoritative and resumes after the need is fulfilled.
- Once both parents reach home for a birth, the family sequence lasts exactly 15 simulated seconds.
- Hearts-only family time lasts from second 0 through 5; the stork flight runs from second 5 through 10; children are created exactly at second 7.5.
- Parents remain unavailable until second 15 even though the children already exist from second 7.5 onward.
- Completing the birth family sequence sets both parents' sleep to 100.
- Children cannot receive equipment assignments.
- A child's person detail view is read-only and exposes only name, age, parents and home.
- Child age is derived only from `bornAtTick` and the total childhood duration: five simulated minutes map linearly to ages 0 through 18; age is not stored as separate state.

