/**
 * The one place where the type checker takes someone's word. GitHub answers in the shape that a
 * question asks for, and the files of the plan have what this tool wrote in them. Checking either
 * again at run time would need a copy of every type. The fakes in tests go through it too. Lint allows a cast here and nowhere else.
 */
export const trusted = <Shape>(value: unknown): Shape => value as Shape
