function(instance, properties) {
    if (properties.display_as === 'Inline') {
        instance.canvas.innerHTML = `
			<img 
				src="https://cdn.simplepdf.com/simple-pdf/assets/bubble-inline-preview.png" 
				style="height: 100%; width:100%; object-fit: contain"
				/>
		`;
        return;
    }
    
    try {
        const [fontFamily, fontWeight] =  properties.bubble.font_face().split(':::');

        if (properties.bubble.bold()) {
            instance.canvas.style.fontWeight = 'bold';
        }

        if (properties.bubble.italic()) {
            instance.canvas.style.fontStyle = 'italic';
        }

        if (properties.bubble.underline()) {
            instance.canvas.style.textDecoration = 'underline';
        }

        instance.canvas.style.textAlign = properties.bubble.font_alignment();
        instance.canvas.style.fontSize = `${properties.bubble.font_size()}px`;
        instance.canvas.style.fontFamily = fontFamily;
        instance.canvas.style.fontWeight = fontWeight;
        instance.canvas.style.color = properties.bubble.font_color();



        instance.canvas.innerHTML = properties.button_text ? `<span>${properties.button_text}</span>` : null;
    } catch(e) {
        console.warn("Something went wrong when displaying the preview: contact bubble@simplepdf.com");
        console.warn(e);
    }
}
