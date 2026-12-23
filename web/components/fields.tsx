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
  onValue(value: string): void;
  options: readonly Option[];
}) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>{props.label}</FieldLabel>
      <NativeSelect
        id={id}
        className="w-full"
        value={props.value}
        onChange={(event) => props.onValue(event.currentTarget.value)}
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
