import {db} from "@/db/client.ts";
import {Directory, Encoding, Filesystem} from "@capacitor/filesystem";
import {subjectsTable} from "@/db/schema.ts";
import testDatabaseUrl from "./database.sqlite?url";
import testAlgo from "./testalgo.js?url";

const TEST_ALGO = `
console.log("WORKER STARTED")
onmessage = (s)=>{
        setTimeout(()=>{
        postMessage({requestId: "test", payload: {test: 2}, event: "response"})            
        }, 3000)
}
`

async function writeSampleFiles() {
    const algoResponse = await fetch(testAlgo)
    if (algoResponse.ok) {
        await Filesystem.writeFile({
            directory: Directory.Data,
            path: "subjects/test_sub/algorithm.js",
            data: await algoResponse.blob(),
            recursive: true,
            encoding: Encoding.UTF8
        })
    }


    const response = await fetch(testDatabaseUrl)
    if (!response.ok) {
        throw new Error(`Failed to load sample database: ${response.status} ${response.statusText}`)
    }

    const bytes = new Uint8Array(await response.arrayBuffer())
    let binary = ""
    const chunkSize = 0x8000
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
    }

    await Filesystem.writeFile({
        directory: Directory.Data,
        path: "subjects/test_sub/database.db",
        data: btoa(binary),
        recursive: true,
    })
}

const copyFromServer = async ({directory, path}: { directory: Directory, path: string }, url: string) => {
    const response = await fetch(url)
    console.log("fetchin", url)
    if (!response.ok) return

    const html = await response.text()
    const hrefs = html.matchAll(/href="([^"]+)"/g)
    const files = []
    for (const href of hrefs) {
        console.log(href)
        const link = href[1]
        if (link.startsWith("http")) continue
        if (link.replace("./", "").replace("../", "").trim() === "") continue
        if (link.endsWith(".js") || link.endsWith(".sqlite") || link.endsWith(".html") || link.endsWith(".ts") || link.endsWith(".css")) {
            const linkUrl = url + link.replace("./", "")
            files.push({
                type: "file",
                url: linkUrl,
                path: link.replace("./", "")
            })
        } else {
            const linkUrl = url + link.replace("./", "")
            files.push({
                type: "dir", url: linkUrl, path: link.replace("./", "")
            })
        }
    }
    console.log(files)
    for (const file of files) {
        if (file.type === "file") {

            const fileResponse = await fetch(file.url)
            if (!fileResponse.ok) {
                throw new Error(`Failed to load sample database: ${fileResponse.status} ${fileResponse.statusText}`)
            }
            if (file.path.endsWith("sqlite")) {
                const bytes = new Uint8Array(await fileResponse.arrayBuffer())
                let binary = ""
                const chunkSize = 0x8000
                for (let offset = 0; offset < bytes.length; offset += chunkSize) {
                    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
                }

                const res = await Filesystem.writeFile({
                    directory: Directory.Data,
                    path: path + file.path,
                    data: btoa(binary),
                    recursive: true,
                })
                console.log("COPIED", path + file.path, res.uri)
            } else {
                const res = await Filesystem.writeFile({
                    directory: Directory.Data,
                    path: path + file.path,
                    data: await fileResponse.text(),
                    recursive: true,
                    encoding: Encoding.UTF8
                })
                console.log("COPIED", path + file.path, res.uri)
            }
        } else {
            console.log("Dir", file.url)
            await copyFromServer({directory, path: path + file.path}, file.url)
        }
    }
}

export async function initSample() {
    const subjects = await db.query.subjects.findMany({
        where: {id: "test-sub"}
    })

    // await writeSampleFiles()
    await copyFromServer({directory: Directory.Data, path: "subjects/test_sub/"}, "http://10.70.182.55:8081/")

    if (subjects.length === 0) {
        await db.insert(subjectsTable).values({
            id: "test-sub",
            root: "subjects/test_sub",
        })
    }
}