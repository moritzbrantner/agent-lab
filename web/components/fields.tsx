"use client";

import { Field, FieldLabel } from "@moritzbrantner/ui/components/stable/field";
import {
  NativeSelect,
  NativeSelectOption,
} from "@moritzbrantner/ui/components/stable/native-select";
import { useId } from "react";

export type Option = readonly [value: string, label: string];

export function SelectField(props: {
  label: string;
  value: string;
  /** Undefined while nothing could keep a choice: the field is then disabled and takes none. */
  onValue: ((value: string) => void) | undefined;
  options: readonly Option[];
}) {
  const { onValue } = props;
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <NativeSelect
        id={id}
        className="w-full"
        value={props.value}
        disabled={!onValue}
        onChange={onValue && ((event) => onValue(event.currentTarget.value))}
      >
        {props.options.map(([option, text]) => (
          <NativeSelectOption key={option} value={option}>
            {text}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </Field>
  );
}
