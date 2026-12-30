// Links, chapters and checkboxes also work without scripts.
(() => {
    const contents = document.querySelector('#contents details');
    const wide = window.matchMedia('(min-width: 960px)');
    function layout() {
        contents.open = wide.matches || location.hash === '#contents' || location.hash === '#steps';
    }
    layout();
    wide.addEventListener('change', layout);
    // Open before the browser moves focus, even if the current hash is already #contents.
    for (const link of document.querySelectorAll('a[href="#contents"]')) {
        link.addEventListener('click', () => { contents.open = true; });
    }
    window.addEventListener('hashchange', () => {
        if (location.hash === '#contents' || location.hash === '#steps') contents.open = true;
    });

    // The first chapter still below the sticky header is the current one.
    if ('IntersectionObserver' in window) {
        const links = [...contents.querySelectorAll('a')];
        const visible = new Set();
        const observer = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (entry.isIntersecting) visible.add(entry.target.id);
                else visible.delete(entry.target.id);
            }
            const current = links.find(link => visible.has(link.hash.slice(1)));
            for (const link of links) {
                if (link === current) link.setAttribute('aria-current', 'location');
                else link.removeAttribute('aria-current');
            }
        }, { rootMargin: '-88px 0px 0px' });
        document.querySelectorAll('article > section').forEach(section => observer.observe(section));
    }

    // Print the actual controls so even partial progress survives. The browser's
    // own Print command still prints the whole article.
    const guide = document.querySelector('.bm-resource');
    for (const button of guide.querySelectorAll('.guide-print')) {
        button.hidden = false;
        button.addEventListener('click', () => {
            guide.classList.add('print-checklists');
            window.print();
        });
    }
    window.addEventListener('afterprint', () => guide.classList.remove('print-checklists'));
})();
