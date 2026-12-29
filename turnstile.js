// Shared with the app's waitlist bundle. No Cloudflare requests on page load.
// https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/widget-configurations/
(() => {
    let loading;

    function loadWidget() {
        if (window.turnstile) return Promise.resolve(window.turnstile);
        if (loading) return loading;
        loading = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const fail = () => {
                clearTimeout(timer);
                script.remove();
                reject(new Error('Verification unavailable'));
            };
            const timer = setTimeout(fail, 10000);
            script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
            script.async = true;
            script.onerror = fail;
            script.onload = () => {
                if (!window.turnstile) return fail();
                clearTimeout(timer);
                resolve(window.turnstile);
            };
            document.head.appendChild(script);
        }).finally(() => { loading = undefined; });
        return loading;
    }

    async function getSitekey(base) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await fetch(base + '/contact/turnstile', {
                cache: 'no-store', credentials: 'omit', signal: controller.signal,
            });
            // An older API returns either 404 or the SPA fallback's 200 JSON.
            // Only the POST decides whether a tokenless client can submit.
            if (response.status === 404) return null;
            if (!response.ok) throw new Error('Verification unavailable');
            const config = await response.json();
            if (config.detail === 'Not found' || config.sitekey === null) return null;
            if (typeof config.sitekey !== 'string' || !config.sitekey) throw new Error('Invalid widget');
            return config.sitekey;
        } finally {
            clearTimeout(timer);
        }
    }

    // Render only on a valid submit. Never cache an answer between attempts,
    // including retries after a refused address or a lost server response.
    window.cohiTurnstile = async (base, action, container, signal) => {
        const sitekey = await getSitekey(base);
        if (!sitekey) return undefined;
        if (signal?.aborted) throw new Error('Cancelled');
        const widget = await loadWidget();
        if (signal?.aborted || !container?.isConnected) throw new Error('Cancelled');
        container.hidden = false;
        let id, timer, fail;
        try {
            return await new Promise((resolve, reject) => {
                fail = () => {
                    reject(new Error('Verification failed'));
                    return true;
                };
                signal?.addEventListener('abort', fail);
                timer = setTimeout(fail, 180000);
                id = widget.render(container, {
                    sitekey, action, appearance: 'interaction-only', size: 'compact',
                    retry: 'never', 'refresh-expired': 'never', 'refresh-timeout': 'never',
                    'response-field': false,
                    callback: token => token ? resolve(token) : fail(),
                    'before-interactive-callback': () => container.scrollIntoView({ block: 'nearest' }),
                    'error-callback': fail, 'expired-callback': fail,
                    'timeout-callback': fail, 'unsupported-callback': fail,
                });
                if (id == null) fail();
            });
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', fail);
            container.hidden = true;
            if (id != null) widget.remove(id);
        }
    };
})();
