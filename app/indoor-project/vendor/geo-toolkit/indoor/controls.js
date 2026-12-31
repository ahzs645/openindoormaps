import { indoorOverview } from './floors.js';
import { selectIndoorJourney } from './journey.js';
/** Metres across the ground along a step. */
const walked = (points) => points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i][0], y - points[i][1]), 0) * 0.3048;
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
            /** With a guide the camera travels to the step, facing the way it goes. */
            function shown(path, steps) {
                return (index, guide) => {
                    const step = index === undefined ? undefined : steps[index];
                    view.follow(step && guide);
                    view.setRoute(path);
                    setFloor((step && guide?.floor) ?? projection.floorOf(step?.levelId ?? path.nodes[0].levelId));
                    if (step)
                        view.focusStep(step, guide);
                };
            }
            return {
                setFloor,
                setPlan: view.setPlan,
                setBearing: view.setBearing,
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
                /** Shows a walk that was worked out elsewhere, such as one under rules the visitor does not know. */
                drawRoute(path, steps) {
                    if (!path.nodes.length || path.nodes.length !== path.edges.length + 1)
                        throw new Error('Invalid indoor route shape');
                    return { show: shown(path, steps) };
                },
                clearRoute() {
                    view.follow(undefined);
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
                        steps: instructions.map((s) => ({
                            floor: projection.floorOf(s.levelId),
                            message: s.message,
                            metres: walked(s.pointsFeet),
                        })),
                        show: shown(path, instructions),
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
