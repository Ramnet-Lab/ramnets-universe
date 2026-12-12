// Run the browser's deck bake, filtering and cost checks through the repository's WebGPU test runner.
process.argv.splice( 2, 0, 'surface-harness-deck' );
await import( './run.mjs' );
