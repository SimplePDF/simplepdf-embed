import { isTextUIPart, type UIMessage } from 'ai'
import type { ReactElement } from 'react'
import ReactMarkdown from 'react-markdown'
import { imageReference, type LocalImage } from '../../lib/tools/build_images'

type ChatUserMessageProps = {
  message: UIMessage
  images: LocalImage[]
}

// The model sees only the local asset references appended to the prompt.
// Replace that suffix with the same thumbnails the user saw before sending.
export const ChatUserMessage = ({ message, images }: ChatUserMessageProps): ReactElement | null => {
  const text = message.parts
    .filter(isTextUIPart)
    .map((part) => part.text)
    .join('\n\n')
  if (!text) return null
  const suffix = images.map(imageReference).join('\n')
  const prompt = images.length ? text.slice(0, -suffix.length).trimEnd() : text
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-xl bg-sky-600 px-3 py-2 text-sm leading-relaxed text-white">
        {images.length ? (
          <div className="flex flex-wrap gap-2 py-1">
            {images.map((image) => (
              <img
                key={image.path}
                src={image.dataUrl}
                alt={image.path}
                className="size-16 rounded-lg bg-white object-contain"
              />
            ))}
          </div>
        ) : null}
        <div className="prose prose-sm max-w-none prose-p:my-1 prose-ul:my-1 prose-li:my-0">
          <ReactMarkdown
            components={{
              img: ({ alt, src }) => alt || src,
              strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
            }}
          >
            {prompt}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  )
}
