import { indoorOverview } from './floors.js';
import { selectIndoorJourney } from './journey.js';
export function createIndoorVisitor(options) {
    const { directory, projection, floors } = options;
    if (!floors.includes(options.initial))
        throw new Error('Unknown initial floor');
    function place(key) {
        const p = directory.get(key);
        if (!p)
            throw new Error('Unknown indoor destination.');
        return p;
    }
    return {
        version: 2,
        directory,
        floors,
        selectIndoorJourney,
        mount(host, notify, select, onFloor, onOutline, roomLabels) {
            let floor = options.initial;
            function visitBuilding(id) {
                if (options.buildingFloor)
                    setFloor(options.buildingFloor(id, floor));
            }
            const view = options.createView(host, floor, notify, (number) => {
                const selected = directory.pick(number, floor);
                if (selected)
                    select(selected);
            }, visitBuilding, 'docked', onOutline, roomLabels);
            const style = document.createElement('style');
            if (options.style) {
                style.textContent = options.style;
                host.append(style);
            }
            host.classList.add('scene-viewport');
            function setFloor(next) {
                if (next === floor)
                    return;
                if (!floors.includes(next))
                    throw new Error('Unknown floor');
                view.setFloor(next);
                floor = next;
                onFloor(next);
            }
            return {
                setFloor,
                setPlan: view.setPlan,
                setSteps: view.setSteps,
                zoom: view.zoom,
                tilt: view.tilt,
                fit: view.fit,
                retry: view.retry,
                focusBuilding(id) {
                    visitBuilding(id);
                    view.focusBuilding(id);
                },
                focus(key) {
                    const p = place(key);
                    setFloor(p.floor);
                    view.focusPlace(options.label(p), p.local);
                },
                clearRoute() {
                    view.setRoute(undefined);
                },
                async directions(from, to, profile, signal) {
                    signal.throwIfAborted();
                    const { path, warnings, instructions, metres } = await options.directions(place(from).key, place(to).key, profile, signal);
                    signal.throwIfAborted();
                    return {
                        line: indoorOverview(path, projection),
                        metres,
                        warnings,
                        steps: instructions.map((s) => ({ floor: projection.floorOf(s.levelId), message: s.message })),
                        show(index) {
                            const step = index === undefined ? undefined : instructions[index];
                            setFloor(projection.floorOf(step?.levelId ?? path.nodes[0].levelId));
                            view.setRoute(path);
                            if (step)
                                view.focusStep(step);
                        },
                    };
                },
                dispose() {
                    view.dispose();
                    style.remove();
                    host.classList.remove('scene-viewport');
                },
            };
        },
    };
}
