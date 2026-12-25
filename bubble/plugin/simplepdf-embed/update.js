function(instance, properties, context, rest) {
    
    const locale = (() => {
        switch (properties.locale) {
          case 'English':
            return 'en';
          case 'Deutsch':
            return 'de';
          case 'Português':
            return 'pt';
          case 'Español':
            return 'es';
          case 'Français':
            return 'fr';
          case 'Italiano':
            return 'it';
          case 'Dutch':
            return 'nl';
          default:
            return 'en';
        }
      })();

    if (properties.display_as === 'Inline') {
        const companyIdentifier = (context.keys.COMPANY_IDENTIFIER ?? 'bubble').toLowerCase();

        const pdfURL = (() => {
            if (!properties.pdf_url) {
                return null;
            }

            try {
                return new URL(properties.pdf_url, document.baseURI).href;
            } catch (error) {
                return null;
            }
        })();

        const inlineKey = JSON.stringify([companyIdentifier, locale, pdfURL, properties.context]);

        if (instance.data.inlineKey === inlineKey) {
            return;
        }

        instance.data.inlineKey = inlineKey;
        instance.data.inlineEmbed?.lifecycle.dispose();
        instance.data.inlineEmbed = null;
        instance.canvas.innerHTML = '';

        window.simplePDFEmbedCore
            .then(({ createEmbed }) => {
                const isStale = instance.data.inlineKey !== inlineKey || instance.data.inlineEmbed !== null;
                if (isStale) {
                    return;
                }

                instance.data.inlineEmbed = createEmbed({
                    target: instance.canvas,
                    companyIdentifier,
                    locale,
                    context: properties.context === null ? undefined : { bubble: properties.context },
                    document: pdfURL === null ? undefined : { url: pdfURL },
                    webMCP: { enabled: true },
                });
            })
            .catch((error) => {
                console.error('SimplePDF: the inline editor could not load', error);
            });
        return;
    }
    
	if (
        instance.canvas.dataset.pdf_url === properties.pdf_url && 
        instance.canvas.dataset.context === properties.context && 
        instance.canvas.dataset.button_text === properties.button_text &&
        instance.canvas.dataset.locale === locale
    ) {
    	return;
	} 
    
    instance.canvas.dataset.pdf_url = properties.pdf_url;
    instance.canvas.dataset.context = properties.context;
    instance.canvas.dataset.button_text = properties.button_text;
    instance.canvas.dataset.locale = locale;

    if (instance.canvas.dataset.has_listener) {
       return;
    }
    
    const openEditorHandler = (e) => {
        const pdfURLDataset = e.target.dataset.pdf_url;
        const context = e.target.dataset.context === "null" ? null :  { bubble: e.target.dataset.context };
        const pdfURL = pdfURLDataset === "null" ? "" : pdfURLDataset;
        
        const sanitizedUrl = pdfURL.startsWith('//') ? `https:${pdfURL}` : pdfURL;

        window.simplePDF.setConfig({ locale: e.target.dataset.locale });
    	window.simplePDF.openEditor({ href: sanitizedUrl, context })
    };
    

	instance.canvas.addEventListener('click', openEditorHandler);
    instance.canvas.dataset.has_listener = true;
    instance.canvas.innerHTML = instance.canvas.dataset.button_text !== "null" ? `<span style="pointer-events:none">${instance.canvas.dataset.button_text}</span>` : null;
	
}
