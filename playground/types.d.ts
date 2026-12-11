// Bun reads a .jsonc file as the value in it. The only one here is the code frame's theme.
declare module '*.jsonc' {
  const theme: import('shiki/core').ThemeRegistrationRaw & { name: string };
  export default theme;
}
