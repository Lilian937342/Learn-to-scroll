import {Directory, Encoding, Filesystem} from "@capacitor/filesystem";

function resolveRelativePath(baseDir: string, relativeRef: string): string | null {
    const cleaned = relativeRef.split('?')[0].split('#')[0].trim();
    if (!cleaned || /^(https?:|data:|javascript:|mailto:|blob:)/i.test(cleaned)) {
        return null;
    }

    const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
    const relParts = cleaned.split('/').filter(Boolean);
    const stack = [...baseParts];

    for (const part of relParts) {
        if (part === '.') continue;
        if (part === '..') {
            if (stack.length === 0) return null;
            stack.pop();
        } else {
            stack.push(part);
        }
    }

    return stack.join('/');
}


export const generateBlob = async (root: { directory: Directory, path: string }) => {
    console.log("Generating blob for", root)
    const files = await Filesystem.readdir({
        directory: root.directory,
        path: root.path
    })


    const appRootContent = await Filesystem.readFile({
        directory: root.directory,
        path: root.path + "/app.html",
        encoding: Encoding.UTF8
    })
    // console.log("START GENERATING", appRootContent.data)

    let html = appRootContent.data instanceof Blob ? await appRootContent.data.text() : appRootContent.data
    const styleMatches = html.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*\/?>/gi)
    for (const [styleMatch, href] of styleMatches) {
        const path = resolveRelativePath(root.path, href)
        if (!path) continue
        const content = await Filesystem.readFile({
            directory: root.directory, path, encoding: Encoding.UTF8
        })
        console.log("Adding", path)
        html = html.replace(styleMatch, `<style>${content.data}</style>`)
    }

    const scriptMatches = html.matchAll(/<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi)
    for (const [scriptMatch, attr1, src, attr2] of scriptMatches) {
        const path = resolveRelativePath(root.path, src)
        if (!path) continue
        const content = await Filesystem.readFile({
            directory: root.directory, path, encoding: Encoding.UTF8
        })
        console.log("Adding", path)
        html = html.replace(scriptMatch, `<script>${content.data}</script>`)
    }
    // console.log("Final html", html)
    return new Blob([html], { type: 'text/html;charset=utf-8' })
}