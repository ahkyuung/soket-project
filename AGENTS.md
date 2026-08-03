# Code Review Guidelines

When reviewing code, check for these criteria:

## Architecture
- **Single Responsibility Principle** — each function/module should do one thing
- **Functional style over procedural** — prefer pure functions, avoid side effects, minimize mutation

## Naming Conventions
- Constants: `UPPER_SNAKE_CASE`
- Everything else (variables, functions, parameters): `camelCase`

## JS/TS Specific
- Arrow functions only (no `function` keyword)
- `async/await` only (no `.then()` chains)
- Use modern syntax (destructuring, optional chaining, nullish coalescing, etc.)

## General
- Check for bugs and security issues
- Be concise — only report actual violations
