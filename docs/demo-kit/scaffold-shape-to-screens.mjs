/* GENERATED FILE - DO NOT EDIT BY HAND.
 *
 * Source of truth: backend/src/services/sbp/demoScaffold/shapeToScreens.ts
 * Regenerate:      node scripts/generateDemoKitAssets.js
 * Verified by:     demoKit.drift.test.ts (fails CI if this file is stale)
 *
 * It is TypeScript upstream because the platform runs the same derivation server-side,
 * and two copies of one derivation is a drift waiting to happen. What you are reading is
 * that source with its types removed.
 */
/**
 * THE SCREEN SET COMES FROM HOW THE BUSINESS RUNS.
 *
 * This is the half of the fix that changes what a generated demo looks like. `operatingModel.ts`
 * made the shape a declared, evidenced claim; this turns that claim into the screens.
 *
 * What it replaces: `scaffold-demo-spec.mjs` emitted `today`, a list per table, `approvals`,
 * `activity`, `who-does-what` and `rules` unconditionally, in navigation groups literally named
 * Work, Records and System, whatever the business was. A dispatch operation, a clinic and a
 * loan book all came out as the same app with different nouns.
 *
 * ## Three rules it holds to
 *
 * **The lead screen is the business's own question.** A coverage business opens on the calendar,
 * because its question is "what is still uncovered and how long is left". A staged business
 * opens on the board, because its question is "where is everything stuck". A decision business
 * opens on the queue. The lead screen is the one a person would actually open first.
 *
 * **A shape with no archetype says so out loud.** Four of the eight operating models have no
 * screen type behind them yet. Those fall back to a list AND record the reason in `notes`, so a
 * demo that could not be drawn properly can be told from one that was never meant to be. The
 * silent fallback to tables is the defect this whole change exists to end; a loud one is honest.
 *
 * **The trust screens are not the business's shape.** `who-does-what` and `rules` stay on every
 * demo, because they are this product's promise rather than this business's workflow. What goes
 * is the pretence that Work, Records and System are a navigation anyone chose: the groups are
 * now named after the work the business actually does.
 *
 * Pure. No I/O.
 *
 * Emitted to the kit as `scaffold-shape-to-screens.mjs` from these same bytes, the way
 * `scaffold-demo-events.mjs` already is, so the student-facing scaffold and the platform cannot
 * come to disagree about what a business's shape means.
 *
 * ## The caller owns the records
 *
 * Pass `lists` and this uses the list screens the caller already built, with their own ids and
 * their own links back to the stories. Called without `lists` it builds plain ones, so it is
 * still usable alone and testable without a scaffold around it. The alternative was a second
 * set of list screens sitting beside the caller's, which is two screens per record and a
 * navigation that offers the same table twice.
 */
/** What each operating model leads with, and what its work is called in the navigation. */
export const LEADS = {
    queue: { screen: 'queue', group: 'Decisions', icon: 'check' },
    pipeline: { screen: 'board', group: 'Pipeline', icon: 'flow' },
    coverage: { screen: 'schedule', group: 'Coverage', icon: 'calendar' },
    dispatch: { screen: 'schedule', group: 'Dispatch', icon: 'calendar' },
    casefile: { screen: 'casefile', group: 'Cases', icon: 'doc' },
    reconciliation: { screen: 'ledger', group: 'Exceptions', icon: 'grid' },
    monitor: { screen: 'monitor', group: 'Signals', icon: 'grid' },
    catalog: { screen: 'list', group: 'Records', icon: 'grid' },
};
/**
 * The eight kinds, as a runtime list, taken from the archetype table itself.
 *
 * Derived from `LEADS` rather than written again, so a kind that has no entry there cannot be
 * accepted anywhere. Mirrored from `demoShape/operatingModel.ts` rather than imported, because
 * this module is emitted as a standalone `.mjs` that runs inside a student's repo where
 * `../demoShape/operatingModel` does not exist. `shapeToScreens.test.ts` asserts the two lists
 * are identical, so the mirror cannot drift in silence.
 */
export const SHAPE_KINDS = Object.keys(LEADS);
/**
 * The models whose lead screen is the best the DATA allows rather than the best there is, with
 * the reason stated so a reader can tell a limitation from an oversight.
 *
 * Listed explicitly rather than inferred, so closing one means deleting its entry and the note
 * stops appearing by itself. An empty map here would be a claim that every model is fully served.
 *
 * Only `dispatch` remains. It used to say a map was impossible because no field kind could state
 * a location, and that was true until `geo` was added. So the note changed with the facts: the
 * map is now WORK NOBODY HAS DONE rather than something the data cannot support. Saying it the
 * old way after adding the field would have been a comment outliving its own reason.
 */
const PARTLY_SERVED = {
    dispatch: 'a map is not built yet; the data model can now state a place with a `geo` field, so '
        + 'this is work nobody has done rather than something the data cannot support, and it leads '
        + 'with the schedule grouped by where the work is in the meantime',
};
const fieldsOf = (e) => (e && e.fields) || [];
/** The first field of any of these types, or null. Declaration order is the business's order. */
function firstOfType(entity, types) {
    for (const f of fieldsOf(entity))
        if (f.type && types.indexOf(f.type) >= 0)
            return f;
    return null;
}
/** An enum with enough values to be stages rather than a yes or no. */
function stageField(entity) {
    const status = entity && entity.status;
    for (const f of fieldsOf(entity)) {
        if (f.type !== 'enum' || !f.values || f.values.length < 2)
            continue;
        if (status && f.key === status)
            return f;
    }
    for (const f of fieldsOf(entity)) {
        if (f.type === 'enum' && f.values && f.values.length >= 2)
            return f;
    }
    return null;
}
/*
 * WHAT EACH ARCHETYPE NEEDS FROM THE DATA, each expression written ONCE.
 *
 * `leadScreen` uses these to build, and `archetypeSupported` uses them to answer "could this
 * have been built". Two readers, one definition. Written twice they would drift, and the day
 * they drifted the engine would decline to draw a screen while something else reported that it
 * should have been there.
 */
/** Dates and datetimes, in declared order. A schedule needs two: a start and an end. */
function timeFields(entity) {
    return fieldsOf(entity).filter((f) => f.type === 'datetime' || f.type === 'date');
}
/** Does anything POINT AT this record? Without it a case file gathers nothing. */
function gathersOn(primary, entities) {
    return Object.keys(entities)
        .filter((key) => key !== primary)
        .some((key) => fieldsOf(entities[key]).some((f) => f.type === 'ref' && f.ref === primary));
}
/** The other side of a ledger: the record that points AT this one, and the field that does it. */
function otherSideOf(primary, entities) {
    for (const key of Object.keys(entities)) {
        if (key === primary)
            continue;
        const ref = fieldsOf(entities[key]).find((f) => f.type === 'ref' && f.ref === primary);
        if (ref)
            return { key, ref };
    }
    return null;
}
/** A field that states a LIMIT. A `number` has no line to cross, so it is not a measure here. */
function measureField(entity) {
    return fieldsOf(entity).find((f) => f.type === 'meter') || null;
}
/**
 * Could this kind's archetype have been drawn from this data?
 *
 * Exported because a spec missing its archetype screen means two different things, and only this
 * can tell them apart: the data could not carry it, which is a documented fallback and not worth
 * a reader's attention, or the data could and the screen is gone, which is a deleted screen or
 * an emitter bug. `demoSpec/contract.ts` reports only the second.
 *
 * `queue` and `catalog` are true by construction rather than by inspection: a catalog's archetype
 * is a list, which every entity gets, and a queue's is owned by the caller that derives it. For
 * those two, a missing archetype screen is always worth reporting.
 */
export function archetypeSupported(kind, primary, entities) {
    const entity = entities[primary];
    if (kind === 'pipeline')
        return !!stageField(entity);
    if (kind === 'coverage' || kind === 'dispatch')
        return timeFields(entity).length >= 2;
    if (kind === 'casefile')
        return gathersOn(primary, entities);
    if (kind === 'reconciliation')
        return !!otherSideOf(primary, entities);
    if (kind === 'monitor')
        return !!measureField(entity);
    return true;
}
function labelOf(entity, fallback) {
    return (entity && (entity.plural || entity.label)) || fallback;
}
/**
 * Build the lead screen for this operating model.
 *
 * Returns null when the data cannot support it, which is never silent: the caller turns that
 * into a note and falls back to a list. A board with no stages and a schedule with no clock are
 * both worse than the table they replaced.
 */
function leadScreen(input, notes) {
    const entity = input.entities[input.primary];
    const plural = labelOf(entity, 'Records');
    if (input.kind === 'pipeline') {
        const stages = stageField(entity);
        if (!stages) {
            notes.push(`pipeline was claimed but "${input.primary}" has no enum with two or more values, so there are no stages to draw`);
            return null;
        }
        return {
            type: 'board',
            title: `Where every ${(entity && entity.label ? entity.label : 'record').toLowerCase()} is`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            stages: stages.key,
            facts: (entity && entity.columns ? entity.columns : []).filter((c) => c !== stages.key).slice(0, 3),
        };
    }
    if (input.kind === 'coverage' || input.kind === 'dispatch') {
        const times = timeFields(entity);
        if (times.length < 2) {
            notes.push(`${input.kind} was claimed but "${input.primary}" carries fewer than two date fields, so nothing can be placed on a clock`);
            return null;
        }
        const by = firstOfType(entity, ['ref']);
        return {
            type: 'schedule',
            title: plural,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            group: by ? by.key : undefined,
            columns: entity && entity.columns ? entity.columns : undefined,
        };
    }
    if (input.kind === 'casefile') {
        /*
         * A case file is only a case file if something GATHERS on it. With nothing pointing at the
         * subject there are no documents, events or decisions to show, and the page would be a
         * facts panel on its own, which is a worse list than a list.
         */
        if (!gathersOn(input.primary, input.entities)) {
            notes.push(`casefile was claimed but nothing points at "${input.primary}", so no case would gather anything`);
            return null;
        }
        return {
            type: 'casefile',
            title: `${(entity && entity.label) || 'Case'} file`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
        };
    }
    if (input.kind === 'reconciliation') {
        /*
         * The other side is whichever record POINTS AT this one. That is the only honest answer
         * available: a ref is a stated relationship, while matching on amounts or names would be
         * this code deciding what agreement means for a business it knows nothing about.
         */
        const other = otherSideOf(input.primary, input.entities);
        if (!other) {
            notes.push(`reconciliation was claimed but nothing points at "${input.primary}", so there are no two sides to compare`);
            return null;
        }
        return {
            type: 'ledger',
            title: `${plural} against ${labelOf(input.entities[other.key], other.key)}`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            against: other.key,
            via: other.ref.key,
            columns: entity && entity.columns ? entity.columns : undefined,
        };
    }
    if (input.kind === 'monitor') {
        const measure = measureField(entity);
        if (!measure) {
            notes.push(`monitor was claimed but no field of "${input.primary}" states a limit, so there is nothing to be over`);
            return null;
        }
        return {
            type: 'monitor',
            title: `${plural} against their limits`,
            subtitle: entity && entity.purpose ? entity.purpose : undefined,
            entity: input.primary,
            measure: measure.key,
            columns: entity && entity.columns ? entity.columns : undefined,
        };
    }
    if (input.kind === 'queue') {
        // The queue screen is built by the caller, which owns the actions and the guardrail text.
        if (!input.queueScreen) {
            notes.push('queue was claimed but no approval queue was derived, so there is nothing for a person to release');
            return null;
        }
        return null; // The caller's own queue screen leads; nothing new to build.
    }
    return null;
}
/**
 * Turn a claim about the business into the screens and the navigation.
 *
 * The caller still owns the records: every entity gets a list so every record can be opened.
 * What this decides is what LEADS, what the groups are called, and what to say when the shape
 * could not be drawn.
 */
export function shapeToScreens(input) {
    const notes = [];
    const screens = {};
    const lead = LEADS[input.kind] || LEADS.catalog;
    const limitation = PARTLY_SERVED[input.kind];
    if (limitation)
        notes.push(`${input.kind}: ${limitation}`);
    let leadId = '';
    const built = leadScreen(input, notes);
    if (built) {
        leadId = lead.screen;
        screens[leadId] = built;
    }
    else if (input.kind === 'queue' && input.queueScreen) {
        leadId = input.queueScreen;
    }
    /*
     * Every record still gets a list, because a demo whose records cannot be opened is a picture
     * rather than a product. What changed is that a list is no longer the ONLY thing on offer.
     */
    const listed = [];
    const listIdOf = {};
    for (const key of Object.keys(input.entities)) {
        const e = input.entities[key];
        const given = input.lists && input.lists[key];
        if (given) {
            // The caller already built it, links to it and knows which stories it covers.
            listIdOf[key] = given.screen;
            if (given.nav)
                listed.push({ screen: given.screen, label: given.label, icon: given.icon });
            continue;
        }
        const id = `${key.replace(/_/g, '-')}-list`;
        listIdOf[key] = id;
        screens[id] = {
            type: 'list',
            title: labelOf(e, key),
            subtitle: e && e.purpose ? e.purpose : undefined,
            entity: key,
            filter: e && e.status ? e.status : undefined,
        };
        // Only records a person would go looking for earn a place in the navigation.
        if (e && (e.isPeople || e.status || e.title === 'name')) {
            listed.push({ screen: id, label: labelOf(e, key), icon: e && e.isPeople ? 'people' : 'grid' });
        }
    }
    /*
     * The trust screens are this PRODUCT's promise, not this business's workflow, so they stay on
     * every demo. What goes is the pretence that Work, Records and System were a navigation
     * anybody chose.
     */
    screens['who-does-what'] = { type: 'roster', title: 'Who does what', subtitle: 'The split the plan made between agents and people.' };
    screens.rules = { type: 'rules', title: 'Rules and connections', subtitle: 'What the finished system must never do, and what it plugs into.' };
    /*
     * When the shape could not be drawn, the RECORDS lead.
     *
     * Caught by a test: a staged business whose records carry no enum fell through every branch
     * and opened on the Rules page, which is a demo that opens on its own small print. The
     * primary entity's list always exists, because every entity just got one.
     */
    if (!leadId)
        leadId = listIdOf[input.primary] || `${input.primary.replace(/_/g, '-')}-list`;
    const leadItems = [];
    if (leadId) {
        const fromList = (input.lists && Object.values(input.lists).find((l) => l.screen === leadId)) || null;
        const label = screens[leadId] ? String(screens[leadId].title) : fromList ? fromList.label : lead.group;
        leadItems.push({ screen: leadId, label, icon: lead.icon });
    }
    /*
     * The other tables the business WORKS on stay beside the lead rather than dropping into the
     * records. The caller knows which those are from the stories; a data model alone does not say.
     */
    const isWork = (screen) => !!(input.lists && Object.values(input.lists).some((l) => l.screen === screen && l.work));
    const rest = listed.filter((i) => i.screen !== leadId);
    for (const item of rest)
        if (isWork(item.screen))
            leadItems.push(item);
    if (input.queueScreen && input.queueScreen !== leadId) {
        leadItems.push({ screen: input.queueScreen, label: 'Approvals', icon: 'check' });
    }
    /*
     * The home screen keeps its place, because "what should I do now" is a real question. What it
     * stops doing is ANSWERING FIRST for every business alike.
     */
    if (input.homeScreen && input.homeScreen !== leadId) {
        leadItems.push({ screen: input.homeScreen, label: input.homeLabel || 'Today', icon: 'home' });
    }
    const recordItems = rest.filter((i) => !isWork(i.screen));
    if (input.feedScreen)
        recordItems.push({ screen: input.feedScreen, label: 'Activity log', icon: 'list' });
    const nav = [];
    if (leadItems.length)
        nav.push({ group: lead.group, items: leadItems });
    if (recordItems.length)
        nav.push({ group: 'Records', items: recordItems });
    nav.push({
        group: 'How this works',
        items: [
            { screen: 'who-does-what', label: 'Who does what', icon: 'flow' },
            { screen: 'rules', label: 'Rules', icon: 'shield' },
        ],
    });
    return { lead: leadId, screens, nav, notes };
}
