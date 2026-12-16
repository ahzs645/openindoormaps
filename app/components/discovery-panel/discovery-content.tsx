import type { ComponentProps } from "react";
import HospitalDiscoveryView from "./hospital-discovery-view";
import DiscoveryView from "./discovery-view";
import LocationDetail from "./location-detail";
import NavigationView from "./navigation-view";

export type UIMode = "discovery" | "detail" | "navigation";
type Navigation = ComponentProps<typeof NavigationView>;
type Detail = ComponentProps<typeof LocationDetail>;
type Props = Pick<
  Navigation,
  | "indoorGeocoder"
  | "selectedPOI"
  | "floorNames"
  | "hospitalStyle"
  | "handleBackClick"
> &
  Pick<Detail, "handleDirectionsClick" | "onSelectCategory" | "shareUrl"> & {
    mode: UIMode;
    routePreview: boolean;
    topLocations?: ComponentProps<typeof DiscoveryView>["topLocations"];
    onSelectPOI: ComponentProps<typeof HospitalDiscoveryView>["onSelectPOI"];
    discovery: Omit<
      ComponentProps<typeof HospitalDiscoveryView>,
      "indoorGeocoder" | "onSelectPOI"
    >;
    navigation: Omit<
      Navigation,
      | "indoorGeocoder"
      | "selectedPOI"
      | "floorNames"
      | "hospitalStyle"
      | "handleBackClick"
    >;
    navigationKey?: number;
  };

// The renderer owns its camera and data lifecycle. Both renderers go through
// these same discovery, place, directions and turn-by-turn screens.
export function DiscoveryContent({
  mode,
  routePreview,
  topLocations,
  onSelectPOI,
  discovery,
  navigation,
  navigationKey,
  shareUrl,
  onSelectCategory,
  handleDirectionsClick,
  ...common
}: Props) {
  const {
    indoorGeocoder,
    floorNames,
    selectedPOI,
    hospitalStyle,
    handleBackClick,
  } = common;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div
        className={
          routePreview
            ? "min-h-0 flex-1 overflow-hidden p-4"
            : "min-h-0 flex-1 overflow-y-auto p-4"
        }
      >
        {mode === "discovery" &&
          (hospitalStyle ? (
            <HospitalDiscoveryView
              {...discovery}
              indoorGeocoder={indoorGeocoder}
              onSelectPOI={onSelectPOI}
            />
          ) : (
            <DiscoveryView
              indoorGeocoder={indoorGeocoder}
              onSelectPOI={onSelectPOI}
              topLocations={topLocations ?? []}
              floorNames={floorNames}
            />
          ))}
        {mode === "detail" && selectedPOI && (
          <LocationDetail
            key={selectedPOI.id}
            selectedPOI={selectedPOI}
            hospitalStyle={hospitalStyle}
            onSelectCategory={onSelectCategory}
            floorNames={floorNames}
            shareUrl={shareUrl}
            handleDirectionsClick={handleDirectionsClick}
            handleBackClick={handleBackClick}
          />
        )}
        {mode === "navigation" && (
          <NavigationView key={navigationKey} {...common} {...navigation} />
        )}
      </div>
    </div>
  );
}
