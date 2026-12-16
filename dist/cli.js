#!/usr/bin/env node
/**
 * Quadsort Deck SDK — CLI Executable (`quadsort-deck`)
 *
 * Usage:
 *   quadsort-deck build [rootDir] [options]
 *   quadsort-deck dev [rootDir] [options]
 */
import path from 'node:path';
import { buildDeck } from './builder.js';
import { startDevServer } from './dev-server.js';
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
  quadsort-deck dev [rootDir] [options]

Commands:
  build             Compile a deck source project into dist-deck/ and deck.zip
  dev               Start the interactive 3-tab dev workbench with live HMR

Build Options:
  --out, -o <dir>   Unpacked output directory (default: dist-deck)
  --zip, -z <file>  Output .zip archive path (default: deck.zip)
  --no-zip          Build dist-deck/ only without creating a .zip file
  --no-minify       Disable minification for easier debugging

Dev Options:
  --port, -p <num>  Port for the dev workbench server (default: 4173)
  --host [addr]     Host to bind (default: localhost; use 0.0.0.0 for LAN)
  --open            Open the dev workbench in your default browser

Shared Options:
  --config, -c <f>  Path to quadsort.config.{ts,mjs,js,cjs}
  --quiet, -q       Print only errors
  -h, --help        Show this help message
`.trim());
}
function parseCliArgs(argv) {
    const args = [...argv];
    let command = null;
    let help = false;
    const buildOptions = {};
    const devOptions = {};
    for (let i = 0; i < args.length; i += 1) {
        const token = args[i];
        if (token === '-h' || token === '--help') {
            help = true;
            continue;
        }
        if (token === '--no-zip') {
            buildOptions.zipFile = false;
            continue;
        }
        if (token === '--no-minify') {
            buildOptions.minify = false;
            continue;
        }
        if (token === '--open') {
            devOptions.open = true;
            continue;
        }
        if (token === '--quiet' || token === '-q') {
            buildOptions.quiet = true;
            devOptions.quiet = true;
            continue;
        }
        if (token === '--out' || token === '-o') {
            const value = args[i + 1];
            if (!value || value.startsWith('-')) {
                throw new Error(`Missing value for "${token}".`);
            }
            buildOptions.outDir = value;
            i += 1;
            continue;
        }
        if (token === '--zip' || token === '-z') {
            const value = args[i + 1];
            if (!value || value.startsWith('-')) {
                throw new Error(`Missing value for "${token}".`);
            }
            buildOptions.zipFile = value;
            i += 1;
            continue;
        }
        if (token === '--port' || token === '-p') {
            const value = args[i + 1];
            const parsed = Number(value);
            if (!value || !Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
                throw new Error(`Invalid port for "${token}": "${value ?? ''}".`);
            }
            devOptions.port = parsed;
            i += 1;
            continue;
        }
        if (token === '--host') {
            const next = args[i + 1];
            if (next && !next.startsWith('-')) {
                devOptions.host = next;
                i += 1;
            }
            else {
                devOptions.host = '0.0.0.0';
            }
            continue;
        }
        if (token === '--config' || token === '-c') {
            const value = args[i + 1];
            if (!value || value.startsWith('-')) {
                throw new Error(`Missing value for "${token}".`);
            }
            buildOptions.configFile = value;
            devOptions.configFile = value;
            i += 1;
            continue;
        }
        if (token.startsWith('-')) {
            throw new Error(`Unknown option: "${token}". Run "quadsort-deck --help" for usage.`);
        }
        if (!command) {
            command = token;
        }
        else if (!buildOptions.rootDir) {
            buildOptions.rootDir = token;
            devOptions.rootDir = token;
        }
        else {
            throw new Error(`Unexpected extra argument: "${token}".`);
        }
    }
    return { command, help, buildOptions, devOptions };
}
async function runBuild(options) {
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
async function runDev(options) {
    const started = await startDevServer(options);
    if (!options.quiet) {
        console.log(`\nQuadsort Deck Dev Workbench running at ${started.url}`);
        console.log(`  Project : ${started.rootDir}`);
        console.log(`  Tabs    : Cards · Dashboard · Host & Theme`);
        console.log(`  HMR     : Enabled (Vite dev server)`);
        console.log(`  Press Ctrl+C to stop.\n`);
    }
    const shutdown = () => {
        void started.close().finally(() => {
            process.exit(0);
        });
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}
async function main() {
    const { command, help, buildOptions, devOptions } = parseCliArgs(process.argv.slice(2));
    if (help || !command) {
        printHelp();
        process.exitCode = help ? 0 : 1;
        return;
    }
    if (command === 'build') {
        await runBuild(buildOptions);
        return;
    }
    if (command === 'dev') {
        await runDev(devOptions);
        return;
    }
    console.error(`Unknown command "${command}". Expected "build" or "dev".\n`);
    printHelp();
    process.exitCode = 1;
}
main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`\n[quadsort-deck] Error: ${message}`);
    process.exitCode = 1;
});
//# sourceMappingURL=cli.js.map