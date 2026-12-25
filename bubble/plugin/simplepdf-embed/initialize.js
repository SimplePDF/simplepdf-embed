function(instance, context) {
	if (context.keys.COMPANY_IDENTIFIER) {
        window.simplePDF.setConfig({ companyIdentifier: context.keys.COMPANY_IDENTIFIER });
	}
    
 
    instance.canvas.classList.add("simplePDF_clickable");
}
