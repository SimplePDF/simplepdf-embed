function(instance, context) {
    const companyIdentifier = (context.keys.COMPANY_IDENTIFIER || '').trim();
    if (companyIdentifier) {
        window.simplePDF.setConfig({ companyIdentifier });
    }
    
 
    instance.canvas.classList.add("simplePDF_clickable");
}
