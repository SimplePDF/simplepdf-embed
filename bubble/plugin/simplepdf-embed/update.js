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
     	const companyIdentifier = context.keys.COMPANY_IDENTIFIER ?? 'bubble';
     
        const encodedContext = (() => {
            const submissionContext = properties.context;
            if (submissionContext === null) {
              return null;
            }

            try {
              return encodeURIComponent(btoa(JSON.stringify({ bubble: submissionContext })));
            } catch (e) {
              log(`Failed to encode the context: ${JSON.stringify(e)}`, { submissionContext });
              return null;
            }
          })();
        
        const pdfURL = (() => {
            const url = properties.pdf_url;

            if (url === null) {
                return null;
            }
    
            
            const sanitizedUrl = url.startsWith('//') ? `https:${url}` : url;
            
            return sanitizedUrl;
        })();
              
        
        const baseEditorURL = `https://${companyIdentifier}.simplePDF.com/${locale}/editor`;

        const editorURL = pdfURL
            ? `${baseEditorURL}?open=${encodeURIComponent(pdfURL)}${
                encodedContext ? `&context=${encodedContext}` : ""
              }`
            : `${baseEditorURL}${encodedContext ? `?context=${encodedContext}` : ""}`;
        
     
        instance.canvas.innerHTML = `<iframe src="${editorURL}" height="100%" width="100%" frameBorder="0"></iframe>`;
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
