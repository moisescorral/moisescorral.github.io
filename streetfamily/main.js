// main.js -- boot sequence: mount content.zip into the in-memory fs (lazily
// via its central directory when the host supports Range requests, else in
// full), prefetch the boot-critical prefixes, chdir, then instantiate and
// run ikemen.wasm.
"use strict";

// Captures every stdout/stderr line emitted through fs-shim (see emitLine),
// used by test automation and for surfacing panics.
window.__ikemenBootLog = [];

(() => {
	const overlay = document.getElementById("overlay");
	const bar = document.getElementById("progress-bar");
	const status = document.getElementById("status");
	const errorBox = document.getElementById("error");

	function setStatus(text) { status.textContent = text; }
	function setProgress(frac) { bar.style.width = Math.round(frac * 100) + "%"; }
	function showError(text) {
		overlay.classList.remove("hidden");
		errorBox.style.display = "block";
		errorBox.textContent = text;
		setStatus("No se pudo iniciar");
	}

	function fmtMB(n) { return (n / (1024 * 1024)).toFixed(1) + " MB"; }

	async function boot() {
        if(typeof WebAssembly === "undefined") throw new Error("Este navegador no admite WebAssembly. Actualiza Safari.");
        if(!document.createElement("canvas").getContext("webgl2")) throw new Error("No se dispone de WebGL 2. Usa una versión reciente de Safari.");
        try { new DecompressionStream("deflate-raw"); } catch (e) { throw new Error("El navegador no admite la descompresión requerida. Actualiza iPadOS/Safari."); }

		const dlProgress = (loaded, total) => {
			if (total > 0) {
				setProgress(loaded / total);
				setStatus("Descargando recursos… " + fmtMB(loaded) + " / " + fmtMB(total));
			} else {
				setStatus("Descargando recursos… " + fmtMB(loaded));
			}
		};
		// Lazy mode (default): mount only content.zip's central directory and
		// stream file bodies on demand, so chars/stages/sound download when
		// first played. ?eager=1 forces the old full download (debug/escape
		// hatch); hosts without HTTP Range support fall back to it anyway.
		let mode = "eager";
		if (new URLSearchParams(location.search).get("eager") === "1") {
			setStatus("Descargando recursos…");
			await mountZip("content.zip", "/ikemen", dlProgress);
			console.log("fs: eager mode forced (?eager=1)");
		} else {
			setStatus("Leyendo el catálogo…");
			const res = await mountZipIndex("content.zip", "/ikemen", { onProgress: dlProgress });
			if (res.lazy) {
				mode = "lazy";
				console.log("fs: lazy index mounted, " + res.files + " files");
				// Boot-critical prefixes, prefetched in parallel so boot is
				// not a waterfall of tiny Range requests: data/ and font/
				// (motif, lifebar, fonts), external/ (the engine runs
				// external/script/*.lua at startup), video/ (logo.def plays
				// video/ik_logo.webm as the boot storyboard, see
				// content/data/ikemen1/system.def). chars/, stages/ and
				// sound/ (the 5.7 MB soundfont) stay lazy.
				setStatus("Descargando datos iniciales…");
				await prefetchLazy("/ikemen", ["data/", "font/", "external/", "video/"], (done, total) => {
					if (total > 0) {
						setProgress(done / total);
						setStatus("Descargando datos iniciales… " + fmtMB(done) + " / " + fmtMB(total));
					}
				}, ["data/streetfamily/intros/", "data/streetfamily/endings/", "data/streetfamily/credits/"]);
				const st = globalThis.__fsLazyStats;
				console.log("fs: boot prefetch done, " + st.hydrated + "/" + st.files + " files hydrated (" + fmtMB(st.hydratedBytes) + " of " + fmtMB(st.bytes) + ")");
			} else {
				console.log("fs: host lacks Range support, downloaded full bundle");
			}
		}
		setProgress(1);

		// User-supplied game overlay (loader.js): mounts a zip stored in
		// IndexedDB over /ikemen. Catches its own errors; never blocks boot.
		if (window.__ikemenLoader) {
			await window.__ikemenLoader.applyStoredOverlay(setStatus, setProgress);
		}

        // A saved 1.0 configuration can override default 1.1 settings.
        // Query flags let the player choose a loading profile without wiping saves.
        const params = new URLSearchParams(location.search);
        if (params.get("seguro") === "1" || params.get("rapido") === "1") {
            await sfSetLoadingProfile(params.get("seguro") === "1");
        }
		globalThis.process.chdir("/ikemen");

		setStatus("Cargando motor… (" + (mode === "lazy" ? "carga progresiva" : "recursos descargados") + ")");
		const go = new Go();
		go.argv = ["ikemen"];
		let result;
        try {
            // Payload compressed once. Some hosts automatically decode .gz;
            // recognize the WASM header and avoid double decompression.
            const resp = await fetch("ikemen.wasm.gz");
            if (!resp.ok) throw new Error("HTTP " + resp.status);
            let bytes = new Uint8Array(await resp.arrayBuffer());
            if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
                bytes = new Uint8Array(await new Response(
                    new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
                ).arrayBuffer());
            }
            result = await WebAssembly.instantiate(bytes, go.importObject);
        } catch (e) {
            console.warn("Motor comprimido no disponible; usando el original.", e);
            try {
                result = await WebAssembly.instantiateStreaming(fetch("ikemen.wasm"), go.importObject);
            } catch (_) {
                const resp = await fetch("ikemen.wasm");
                if (!resp.ok) throw new Error("ikemen.wasm: HTTP " + resp.status);
                result = await WebAssembly.instantiate(await resp.arrayBuffer(), go.importObject);
            }
        }

		overlay.classList.add("hidden");
		showControlsHint();
		let exitCode = 0;
		go.exit = (code) => { exitCode = code; };
		await go.run(result.instance); // resolves on normal exit, throws on panic/trap
		const msg = "Engine exited with code " + exitCode;
		window.__ikemenBootLog.push(msg);
		if (exitCode !== 0) showError(msg + "\n\nLast output:\n" + window.__ikemenBootLog.slice(-20).join("\n"));
		else setStatus(msg);
	}

	// Autoplay policy: resume WebAudio on the first user gesture. The Go side
	// (audio_js.go) registers window.__ikemenResumeAudio once audio is up.
	const resumeAudio = () => { if (window.__ikemenResumeAudio) window.__ikemenResumeAudio(); };
	window.addEventListener("pointerdown", resumeAudio);
	window.addEventListener("keydown", resumeAudio);

	// Build stamp (written by build/wasm.sh at package time): shown in the
	// footer; loader.js "Check for updates" compares it against a fresh fetch.
	fetch("version.txt").then((r) => (r.ok ? r.text() : null)).then((t) => {
		if (!t) return;
		window.__ikemenBuild = t.trim();
		const credit = document.getElementById("credit");
		if (credit) credit.append(" · build " + window.__ikemenBuild);
	}).catch(() => { /* stamp is optional (absent on bare static hosts) */ });

	boot().catch((err) => {
		const detail = (err && err.stack) ? err.stack : String(err);
		window.__ikemenBootLog.push("BOOT-ERROR: " + detail);
		console.error(err);
		showError(detail + "\n\nLast output:\n" + window.__ikemenBootLog.slice(-20).join("\n"));
	});
})();

// Transient controls hint shown once the engine takes over; any keypress or
// 10 seconds dismisses it. Suppressed on touch devices (they get the overlay
// gamepad instead).
function showControlsHint() {
	if (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) return;
	const el = document.createElement("div");
	el.textContent = "Intro = iniciar · Flechas = mover · Z X C / A S D = atacar · D = transformación · Esc = volver";
	el.style.cssText = "position:fixed;left:50%;bottom:2.2rem;transform:translateX(-50%);" +
		"background:rgba(10,10,14,.85);color:#ddd;padding:.55em 1.1em;border-radius:2em;" +
		"font:14px/1.4 system-ui,sans-serif;z-index:40;pointer-events:none;transition:opacity .6s;white-space:nowrap";
	document.body.appendChild(el);
	const bye = () => {
		el.style.opacity = "0";
		setTimeout(() => el.remove(), 700);
		window.removeEventListener("keydown", bye);
	};
	window.addEventListener("keydown", bye);
	setTimeout(bye, 10000);
}
