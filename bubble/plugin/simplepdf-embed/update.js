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
        const pdfDocument = (() => {
            if (!properties.pdf_url) {
                return undefined;
            }

            const url = (() => {
                try {
                    return new URL(properties.pdf_url, document.baseURI);
                } catch (error) {
                    return null;
                }
            })();
            const isWebLink = url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
            if (!isWebLink) {
                return undefined;
            }

            // An object key's %2F decodes to a folder separator: the name is what follows it, as the editor names a link
            const fileName = url.pathname.substring(url.pathname.lastIndexOf('/') + 1);
            try {
                const decodedFileName = decodeURIComponent(fileName);
                return { url: url.href, name: decodedFileName.substring(decodedFileName.lastIndexOf('/') + 1) || undefined };
            } catch (error) {
                return { url: url.href };
            }
        })();

        const inlineKey = JSON.stringify([locale, pdfDocument?.url, properties.context]);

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
                    companyIdentifier: instance.data.companyIdentifier,
                    locale,
                    context: properties.context === null ? undefined : { bubble: properties.context },
                    document: pdfDocument,
                    webMCP: { enabled: true },
                });
            })
            .catch((error) => {
                console.error('SimplePDF: the inline editor could not load', error);
            });
        return;
    }

    instance.data.inlineEmbed?.lifecycle.dispose();
    instance.data.inlineEmbed = null;
    instance.data.inlineKey = null;

    instance.canvas.dataset.pdf_url = properties.pdf_url;
    instance.canvas.dataset.context = properties.context;
    instance.canvas.dataset.button_text = properties.button_text;
    instance.canvas.dataset.locale = locale;
    instance.canvas.innerHTML = instance.canvas.dataset.button_text !== "null" ? `<span style="pointer-events:none">${instance.canvas.dataset.button_text}</span>` : null;

    if (instance.canvas.dataset.has_listener) {
       return;
    }
    
    const openEditorHandler = (e) => {
        const pdfURLDataset = e.target.dataset.pdf_url;
        const context = e.target.dataset.context === "null" ? undefined : { bubble: e.target.dataset.context };
        const pdfURL = pdfURLDataset === "null" ? "" : pdfURLDataset;
        
        const sanitizedUrl = pdfURL.startsWith('//') ? `https:${pdfURL}` : pdfURL;

        window.simplePDF.setConfig({ locale: e.target.dataset.locale });
    	window.simplePDF.openEditor({ href: sanitizedUrl, context })
    };
    

	instance.canvas.addEventListener('click', openEditorHandler);
    instance.canvas.dataset.has_listener = true;
	
}
