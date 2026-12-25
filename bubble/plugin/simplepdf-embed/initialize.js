function(instance, context) {
    instance.data.companyIdentifier = ((context.keys.COMPANY_IDENTIFIER || '').trim() || 'bubble').toLowerCase();
    window.simplePDF.setConfig({ companyIdentifier: instance.data.companyIdentifier });
    
 
    instance.canvas.classList.add("simplePDF_clickable");
}
