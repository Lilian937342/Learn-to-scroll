#!/usr/bin/env node
/**
 * Quadsort Deck SDK — CLI Executable (`quadsort-deck`)
 *
 * Usage:
 *   quadsort-deck build [rootDir] [options]
 *
 * Options:
 *   --out <dir>       Output directory for the unpacked deck (default: dist-deck)
 *   --zip <file>      Output archive file path (default: deck.zip)
 *   --no-zip          Skip generating the .zip archive
 *   --config <file>   Explicit path to quadsort.config.{ts,mjs,js}
 *   --no-minify       Disable JS/CSS minification (useful for debugging)
 *   --quiet           Suppress non-error output
 *   -h, --help        Show usage help
 */
import path from 'node:path';
import { buildDeck } from './builder.js';
function formatBytes(bytes) {
    if (bytes < 1024)
        return `${bytes} B`;
    if (bytes < 1024 * 1024)
        return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
function printHelp() {
    console.log(`
quadsort-deck — Quadsort Deck SDK CLI

Usage:
  quadsort-deck build [rootDir] [options]

Commands:
  build             Compile a deck source project into dist-deck/ and deck.zip

Options:
  --out <dir>       Unpacked output directory (default: dist-deck)
  --zip <file>      Output .zip archive path (default: deck.zip)
  --no-zip          Build dist-deck/ only without creating a .zip file
  --config <file>   Path to quadsort.config.{ts,mjs,js,cjs}
  --no-minify       Disable minification for easier debugging
  --quiet           Print only errors
  -h, --help        Show this help message
`.trim());
}
function parseCliArgs(argv) {
    const args = [...argv];
    let command = null;
    let help = false;
    const options = {};
    for (let i = 0; i < args.length; i += 1) {
        const token = args[i];
        if (token === '-h' || token === '--help') {
            help = true;
            continue;
        }
        if (token === '--no-zip') {
            options.zipFile = false;
            continue;
        }
        if (token === '--no-minify') {
            options.minify = false;
            continue;
        }
        if (token === '--quiet' || token === '-q') {
            options.quiet = true;
            continue;
        }
        if (token === '--out' || token === '-o') {
            const value = args[i + 1];
            if (!value || value.startsWith('-')) {
                throw new Error(`Missing value for "${token}".`);
            }
            options.outDir = value;
            i += 1;
            continue;
        }
        if (token === '--zip' || token === '-z') {
            const value = args[i + 1];
            if (!value || value.startsWith('-')) {
                throw new Error(`Missing value for "${token}".`);
            }
            options.zipFile = value;
            i += 1;
            continue;
        }
        if (token === '--config' || token === '-c') {
            const value = args[i + 1];
            if (!value || value.startsWith('-')) {
                throw new Error(`Missing value for "${token}".`);
            }
            options.configFile = value;
            i += 1;
            continue;
        }
        if (token.startsWith('-')) {
            throw new Error(`Unknown option: "${token}". Run "quadsort-deck --help" for usage.`);
        }
        if (!command) {
            command = token;
        }
        else if (!options.rootDir) {
            options.rootDir = token;
        }
        else {
            throw new Error(`Unexpected extra argument: "${token}".`);
        }
    }
    return { command, help, options };
}
async function main() {
    const { command, help, options } = parseCliArgs(process.argv.slice(2));
    if (help || !command) {
        printHelp();
        process.exitCode = help ? 0 : 1;
        return;
    }
    if (command !== 'build') {
        console.error(`Unknown command "${command}". Expected "build".\n`);
        printHelp();
        process.exitCode = 1;
        return;
    }
    const result = await buildDeck(options);
    if (!options.quiet) {
        const relOut = path.relative(process.cwd(), result.outDir) || '.';
        console.log(`\nBuilt Quadsort deck "${result.metadata.name}" (v${result.metadata.version}) in ${result.durationMs}ms`);
        console.log(`  Output dir : ${relOut}`);
        console.log(`  Database   : ${result.dbFileName}`);
        console.log(`  Entries    : ${result.entries.length}`);
        for (const entry of result.entries) {
            console.log(`    - [${entry.kind}] ${entry.source} -> ${entry.output}`);
        }
        if (result.mediaFileCount > 0) {
            console.log(`  Media      : ${result.mediaFileCount} file(s) copied`);
        }
        if (result.zipPath && result.zipSizeBytes !== null) {
            const relZip = path.relative(process.cwd(), result.zipPath);
            console.log(`  Archive    : ${relZip} (${formatBytes(result.zipSizeBytes)})`);
        }
        if (result.warnings.length > 0) {
            console.log('\nWarnings:');
            for (const warn of result.warnings) {
                console.log(`  ! ${warn}`);
            }
        }
    }
}
main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\n[quadsort-deck] Build failed: ${message}`);
    process.exitCode = 1;
});
//# sourceMappingURL=cli.js.map