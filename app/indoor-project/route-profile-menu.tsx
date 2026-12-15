import { useId } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
  Accessibility,
  Check,
  ChevronDown,
  Footprints,
  Map as MapIcon,
} from "lucide-react";

const profiles = [
  {
    value: "public" as const,
    name: "Walking",
    description: "Walking routes; stairs may be included",
    Icon: Footprints,
  },
  {
    value: "accessible" as const,
    name: "Step-free",
    description: "Uses confirmed connections without stairs",
    Icon: Accessibility,
  },
];

export function ProjectRouteProfileMenu({
  mode,
  onChange,
  label = "Route profile",
  onCampus,
}: {
  mode: "public" | "accessible";
  onChange: (mode: "public" | "accessible") => void;
  label?: string;
  onCampus?: () => void;
}) {
  const id = useId();
  const profile = profiles.find((entry) => entry.value === mode)!;
  return (
    <div className="project-profile-field">
      <label htmlFor={id}>{label}</label>
      <Menu.Root modal={false}>
        <Menu.Trigger asChild>
          <button
            id={id}
            type="button"
            aria-label={label}
            className="project-profile-trigger"
          >
            <profile.Icon size={18} aria-hidden="true" />
            <span>{profile.name}</span>
            <ChevronDown size={17} aria-hidden="true" />
          </button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content
            aria-labelledby={id}
            className="project-profile-menu"
            align="start"
            sideOffset={8}
            collisionPadding={12}
          >
            <Menu.RadioGroup
              value={mode}
              onValueChange={(value) => onChange(value as typeof mode)}
            >
              {profiles.map(({ value, name, description, Icon }) => (
                <Menu.RadioItem
                  key={value}
                  value={value}
                  aria-label={name}
                  className="project-profile-option"
                >
                  <Icon size={19} aria-hidden="true" />
                  <span>
                    <strong>{name}</strong>
                    <small>{description}</small>
                  </span>
                  <Menu.ItemIndicator>
                    <Check size={18} />
                  </Menu.ItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {onCampus && (
              <Menu.Item className="project-profile-option" onSelect={onCampus}>
                <MapIcon size={19} aria-hidden="true" />
                <span>
                  <strong>Four-floor campus map</strong>
                  <small>Compare these places on the campus model</small>
                </span>
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}
