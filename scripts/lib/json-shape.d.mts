export interface Shape {
  types: string[];
  items?: Shape;
  values?: Shape;
  keys?: Record<string, Shape>;
  optional?: true;
}
export function shapeOf(value: unknown): Shape;
export function merge(left: Shape, right: Shape): Shape;
export function neverFilled(shape: Shape, path?: string): string[];
export function differences(actual: Shape, real: Shape, path?: string): string[];
export type PackedShape = string | { is: string; items?: PackedShape; values?: PackedShape; keys?: Record<string, PackedShape> };
export function pack(shape: Shape): PackedShape;
export function unpack(packed: PackedShape): Shape;
